import { Hono } from "hono";
import {
  consumeDenyListCall,
  DENY_LIST_RATE_LIMIT,
  denyListPayload,
} from "../deny-list.js";

/**
 * `GET /v1/deny-list` — the public deny list as JSON (#1161).
 *
 * Free, no key, no payment: the same 230 unique addresses across 4 lists (234 list memberships)
 * the `/lists` page shows, each with its list, source, retrieval date and upstream change date.
 * Mounted before the payment middleware and the free tier on purpose — this is a free artefact,
 * not a paid evaluation, and its own generous per-IP limit is the only gate.
 */
export const denyListRoutes = new Hono();

function limitHeaders(result: ReturnType<typeof consumeDenyListCall>, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "cache-control": "public, max-age=300, s-maxage=300",
    "access-control-allow-origin": "*",
    "ratelimit-policy": `${DENY_LIST_RATE_LIMIT.limit};w=${DENY_LIST_RATE_LIMIT.windowSeconds}`,
    "ratelimit-limit": String(DENY_LIST_RATE_LIMIT.limit),
    "ratelimit-remaining": String(result.remaining),
    "ratelimit-reset": String(Math.ceil(result.resetAt / 1000)),
    "x-ratelimit-limit": String(DENY_LIST_RATE_LIMIT.limit),
    "x-ratelimit-window": String(DENY_LIST_RATE_LIMIT.windowSeconds),
    "x-ratelimit-remaining": String(result.remaining),
    "x-ratelimit-reset": String(Math.ceil(result.resetAt / 1000)),
    ...extra,
  };
}

denyListRoutes.get("/v1/deny-list", (c) => {
  const result = consumeDenyListCall(c.req.raw);
  if (!result.ok) {
    return c.json(
      {
        error: "rate_limited",
        detail: `The free deny-list endpoint allows ${DENY_LIST_RATE_LIMIT.limit} requests per ${DENY_LIST_RATE_LIMIT.windowSeconds} seconds per IP per Worker instance. Retry after ${result.retryAfterSeconds} seconds.`,
        limit: result.limit,
        windowSeconds: DENY_LIST_RATE_LIMIT.windowSeconds,
        retryAfterSeconds: result.retryAfterSeconds,
        scope: DENY_LIST_RATE_LIMIT.scope,
      },
      429,
      limitHeaders(result, { "retry-after": String(result.retryAfterSeconds), "cache-control": "no-store" }),
    );
  }

  return c.json(denyListPayload(), 200, limitHeaders(result));
});
