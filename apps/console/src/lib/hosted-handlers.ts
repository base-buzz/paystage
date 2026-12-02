import { createHash } from "node:crypto";

/**
 * What a hosted endpoint returns once its payment has settled.
 *
 * Each handler is small on purpose, and each one states its contract in `describeHandler` so the listing and the
 * answer cannot disagree. `fetch:` is the only handler that touches a third party: it refuses private targets at
 * registration and again here, does not follow redirects, and gives up after five seconds.
 */

const MAX_BODY = 65_536;
const MAX_UPSTREAM = 65_536;
const FETCH_TIMEOUT_MS = 5_000;

export interface HostedHandlerResult {
  status: number;
  body: unknown;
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
): Promise<HostedHandlerResult> {
  const url = new URL(request.url);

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
    try {
      const upstream = await fetch(target, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: "application/json, text/plain;q=0.9, */*;q=0.8" },
      });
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
