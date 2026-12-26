import { createHash } from "node:crypto";

import { SNAPSHOT_ID_RE } from "./hosted-endpoints";
import { MAX_UPSTREAM } from "./mint/limits";
import { executeReviewQueryFromBytes, MAX_REVIEW_BYTES, REVIEW_OPS } from "./mint/review";
import { sliceSnapshot, type SnapshotGetResult } from "./mint/snapshot";

export { MAX_UPSTREAM };

/**
 * What a hosted endpoint returns once its payment has settled.
 *
 * Each handler is small on purpose, and each one states its contract in `describeHandler` so the listing and the
 * answer cannot disagree. `fetch:` is the only handler that touches a third party: it refuses private targets at
 * registration and again here, does not follow redirects, and gives up after five seconds.
 */

const MAX_BODY = 65_536;
const FETCH_TIMEOUT_MS = 5_000;

export interface HostedHandlerResult {
  status: number;
  body: unknown;
  /** When set, the route serves these exact bytes (Content-Type included) instead of JSON-wrapping `body`. */
  raw?: { bytes: Uint8Array; contentType: string };
  /** Additional response headers for the raw path (range metadata for a snapshot read). */
  extraHeaders?: Record<string, string>;
}

export interface HostedHandlerDeps {
  /** Fetch override for tests; production uses the platform fetch. */
  fetch?: typeof fetch;
  /** Read a minted dataset snapshot by id; injected so the route owns the production store. */
  readSnapshot?: (id: string) => Promise<SnapshotGetResult>;
}

function forbiddenHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^0\./.test(h)) return true;
  return false;
}

export function readBodyLimited(request: Request): Promise<{ ok: true; body: string } | { ok: false }> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY) return Promise.resolve({ ok: false });
  return request
    .text()
    .then((body) => (body.length > MAX_BODY ? { ok: false as const } : { ok: true as const, body }))
    .catch(() => ({ ok: false as const }));
}

export async function runHostedHandler(
  handler: string,
  request: Request,
  body: string,
  deps: HostedHandlerDeps = {},
): Promise<HostedHandlerResult> {
  const url = new URL(request.url);
  const fetchImpl = deps.fetch ?? fetch;

  if (handler.startsWith("dataset:")) {
    const { runDatasetHandler } = await import("./dataset-handlers");
    return runDatasetHandler(handler, request, body);
  }

  if (handler.startsWith("snapshot:")) {
    const id = handler.slice("snapshot:".length);
    if (!SNAPSHOT_ID_RE.test(id)) {
      return { status: 500, body: { handler: "snapshot", error: "the registered snapshot id is not valid" } };
    }
    if (!deps.readSnapshot) {
      return {
        status: 500,
        body: { handler: "snapshot", error: "this route has no snapshot store configured" },
      };
    }
    const stored = await deps.readSnapshot(id);
    if (!stored.ok) {
      if (stored.reason === "not_found") {
        return { status: 404, body: { handler: "snapshot", error: "the snapshot for this endpoint was not found" } };
      }
      return { status: 503, body: { handler: "snapshot", error: "the snapshot store could not be read" } };
    }
    const record = stored.record;
    const slice = sliceSnapshot(record, url);
    if (!slice.ok) {
      return {
        status: slice.status,
        body: { handler: "snapshot", error: slice.detail, total_bytes: record.bytes.byteLength },
      };
    }
    return {
      status: 200,
      body: {
        handler: "snapshot",
        snapshot_id: record.id,
        total_bytes: record.bytes.byteLength,
        rows: record.rows,
        offset: slice.start,
        end: slice.end,
        returned_bytes: slice.bytes.byteLength,
        next_offset: slice.nextOffset,
        eof: slice.eof,
      },
      raw: {
        bytes: slice.bytes,
        contentType: record.contentType?.trim() || "application/octet-stream",
      },
      extraHeaders: {
        "x-snapshot-id": record.id,
        "x-snapshot-total-bytes": String(record.bytes.byteLength),
        "x-snapshot-offset": String(slice.start),
        "x-snapshot-next-offset": String(slice.nextOffset),
        "x-snapshot-eof": String(slice.eof),
      },
    };
  }

  if (handler === "echo") {
    let parsed: unknown = null;
    if (body) {
      try {
        parsed = JSON.parse(body);
      } catch {
        parsed = null;
      }
    }
    return {
      status: 200,
      body: {
        handler: "echo",
        request: {
          method: request.method,
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          body: body || null,
          body_json: parsed,
        },
      },
    };
  }

  if (handler === "json") {
    return {
      status: 200,
      body: {
        handler: "json",
        ok: true,
        note: "a fixed JSON document; it does not echo the request",
        answered_at: new Date().toISOString(),
      },
    };
  }

  if (handler === "sha256") {
    const of = body ? "request body" : "request URL";
    const digest = createHash("sha256").update(body || request.url).digest("hex");
    return { status: 200, body: { handler: "sha256", of, digest } };
  }

  if (handler.startsWith("fetch:")) {
    let target: URL;
    try {
      target = new URL(handler.slice("fetch:".length));
    } catch {
      return { status: 502, body: { handler: "fetch", error: "the registered fetch URL is not valid" } };
    }
    if (target.protocol !== "https:" || forbiddenHost(target.hostname)) {
      return { status: 502, body: { handler: "fetch", error: "the registered fetch URL is not an allowed target" } };
    }
    const reviewOp = url.searchParams.get("review");
    try {
      const upstream = await fetchImpl(target, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: "application/json, text/plain;q=0.9, */*;q=0.8" },
      });

      /**
       * `?review=<op>&columnIndex=<n>` executes one deterministic review query against the source dataset.
       * The same parser/classifier as the report is used, so a claim reproduces exactly; no raw dataset is returned.
       */
      if (reviewOp !== null) {
        const rawColumnIndex = url.searchParams.get("columnIndex");
        if (rawColumnIndex !== null && !/^\d+$/.test(rawColumnIndex)) {
          return { status: 400, body: { handler: "fetch", ok: false, error: "columnIndex must be a non-negative integer" } };
        }
        if (!REVIEW_OPS.includes(reviewOp as (typeof REVIEW_OPS)[number])) {
          return { status: 400, body: { handler: "fetch", ok: false, error: `unknown review query op ${JSON.stringify(reviewOp)}` } };
        }
        const columnIndex = rawColumnIndex === null ? null : Number(rawColumnIndex);
        const bytes = new Uint8Array(await upstream.arrayBuffer());
        if (bytes.byteLength > MAX_REVIEW_BYTES) {
          return {
            status: 413,
            body: {
              handler: "fetch",
              ok: false,
              error: `the upstream dataset is larger than ${MAX_REVIEW_BYTES} bytes`,
            },
          };
        }
        const outcome = executeReviewQueryFromBytes(bytes, { op: reviewOp, columnIndex });
        if (!outcome.ok) {
          return {
            status: 400,
            body: { handler: "fetch", ok: false, query: { op: reviewOp, columnIndex }, error: outcome.error },
          };
        }
        return {
          status: 200,
          body: {
            handler: "fetch",
            ok: true,
            query: { op: reviewOp, columnIndex },
            upstream_status: upstream.status,
            result: outcome.result,
          },
        };
      }

      const text = (await upstream.text()).slice(0, MAX_UPSTREAM);
      return {
        status: 200,
        body: {
          handler: "fetch",
          upstream_status: upstream.status,
          upstream_content_type: upstream.headers.get("content-type"),
          followed_redirects: false,
          body: text,
        },
      };
    } catch {
      return { status: 502, body: { handler: "fetch", error: "the upstream request did not answer" } };
    }
  }

  return { status: 500, body: { error: "the registered handler is not one this route can run" } };
}
