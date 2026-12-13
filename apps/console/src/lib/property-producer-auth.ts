import "server-only";

import type { ConversionRefusalReason } from "./property-conversions";

/**
 * The bearer gate the two producer routes share (#1099).
 *
 * Same credential as `POST /api/property/conversion`: `PROPERTY_CONVERSION_TOKEN` is a server-to-server token, and an
 * unset token refuses every request rather than falling open. The scheduled sync on GitHub holds it as a secret; a
 * browser never does, because a producer writes to the same `events` table every published aggregate reads.
 */
export type ProducerAuth = { ok: true } | { ok: false; status: number; body: unknown };

/** Constant-time-ish comparison: length first, then an XOR accumulation. Neither token is logged. */
function tokenMatches(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i += 1) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export function authorizeProducer(request: Request): ProducerAuth {
  const expected = (process.env.PROPERTY_CONVERSION_TOKEN ?? "").trim();
  if (expected === "") {
    return {
      ok: false,
      status: 503,
      body: {
        ok: false,
        error: "not_configured",
        detail:
          "PROPERTY_CONVERSION_TOKEN is not set, so the producer route refuses every request rather than accepting unauthenticated conversions",
      },
    };
  }
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (bearer === "" || !tokenMatches(bearer, expected)) {
    return {
      ok: false,
      status: 401,
      body: {
        ok: false,
        error: "unauthorized",
        detail: "send Authorization: Bearer <PROPERTY_CONVERSION_TOKEN>; nothing was recorded",
      },
    };
  }
  return { ok: true };
}

/** API status for a producer refusal. A schema failure is ours (503); a failed remote read is a bad gateway (502). */
export function producerStatus(reason: ConversionRefusalReason): number {
  switch (reason) {
    case "not_configured":
    case "events_missing_column":
      return 503;
    case "write_failed":
    case "read_failed":
      return 502;
    case "unknown_metric":
    case "unknown_property":
    case "missing_evidence":
    case "invalid_value":
    case "invalid_at":
      return 400;
  }
}

/** The run id a caller supplied, or one this request generates. It is the `evidence` on every row the run writes. */
export function runIdFrom(request: Request, body: unknown): string {
  const payload = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const fromBody = typeof payload.runId === "string" ? payload.runId.trim() : "";
  if (fromBody !== "") return fromBody;
  const fromHeader = (request.headers.get("x-run-id") ?? "").trim();
  if (fromHeader !== "") return fromHeader;
  return crypto.randomUUID();
}
