import "server-only";

/**
 * The loop's hourly performance, read from the host API and shaped for the dashboard's four charts (#994).
 *
 * **Why the console proxies instead of reading Postgres.** `loop` is not an exposed schema, by the 2026-12-12 decision: the console
 * reads `public.*` over PostgREST, and the loop's read path runs on the host (`bin/loop-api.mjs`) where the database credential already
 * is. `GET /api/admin/loop-telemetry` is the Worker's gate and proxy; this module is the only place that knows the host's URL, its
 * stored token, and the field names of its `GET /telemetry` payload.
 *
 * **The field names are the host's, not guessed.** `bin/loop-api.mjs` selects `closed_total`, `goodput`, `jam` and `max_concurrent_lanes`
 * from `loop.loop_perf_hourly`, and that view's definition is `docs/state/sql/loop-perf-hourly.sql`:
 *
 *   - `closed_total` — rows closed in the hour, the closures-per-hour series;
 *   - `goodput` — `closed_total / (closed_total + bounced + failed + expired)`, a ratio, **null** for an hour with no attempts;
 *   - `jam` — boolean, `queue_waiting > 0 and closed_total = 0`;
 *   - `max_concurrent_lanes` — the widest overlap of taken-to-next-transition intervals in the hour.
 *
 * **A missing value is not a zero.** A `null` goodput means "no attempt was made to complete anything", and drawing it as 0% would claim a
 * collapse that did not happen; the transformation keeps it `null` and the chart omits that hour. An unconfigured or unreachable host is a
 * named failure, never an empty series — an empty 200 would let the page draw zeros as if the loop had stopped closing rows.
 *
 * **The stored token never leaves this server path.** It is sent to the host in the `Authorization` header and is not copied into the
 * returned body, the route's response, or any log line. The browser only ever sees the host's own payload.
 */

export const LOOP_TELEMETRY_PATH = "/telemetry";
const LOOP_TIMEOUT_MS = 5_000;

/** The same four failures the overview's read names, minus the Supabase ones this path cannot produce. */
export type LoopTelemetryFailure = "not_configured" | "forbidden" | "unreachable";

export type LoopTelemetryRead =
  | {
      ok: true;
      /** Parsed only so the page can shape it; the route returns `text` unchanged. */
      body: Record<string, unknown>;
      /** The host's response body, byte-for-byte, so the proxy does not re-encode floats or reorder keys. */
      text: string;
      computedAt: string | null;
    }
  | { ok: false; reason: LoopTelemetryFailure };

/** The four series the admin root draws, plus the hour each point belongs to. */
export interface LoopTelemetrySeries {
  /** ISO timestamps, oldest first. */
  hours: string[];
  /** Rows closed in the hour (`closed_total`). */
  closuresPerHour: number[];
  /** Completion ratio in [0, 1], or `null` for an hour with no attempts (`goodput`). */
  goodput: (number | null)[];
  /** 1 for a jammed hour, 0 otherwise (`jam`: queue waiting and nothing closed). */
  jam: number[];
  /** Maximum concurrent lanes in the hour (`max_concurrent_lanes`). */
  lanes: number[];
  generatedAt: string | null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asCount(value: unknown): number {
  const parsed = asNumber(value);
  return parsed === null ? 0 : Math.max(0, Math.trunc(parsed));
}

function asIso(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/**
 * Shape the host payload into the chart series.
 *
 * The rules, in order: keep only rows with a parseable `hour`; sort oldest first (the host returns newest first); clamp counts to
 * non-negative integers; keep a missing or `null` goodput as `null`; treat any truthy `jam` as 1. The function is pure, so the
 * transformation is the unit under test rather than the chart component.
 */
export function deriveLoopTelemetrySeries(raw: unknown): LoopTelemetrySeries {
  const empty: LoopTelemetrySeries = {
    hours: [],
    closuresPerHour: [],
    goodput: [],
    jam: [],
    lanes: [],
    generatedAt: null,
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;

  const record = raw as Record<string, unknown>;
  const generatedAt = asIso(record.generated_at);
  if (!Array.isArray(record.hours)) return { ...empty, generatedAt };

  const rows: { hour: string; at: number; closed: number; goodput: number | null; jam: number; lanes: number }[] = [];
  for (const entry of record.hours) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const hour = asIso(row.hour);
    if (hour === null) continue;

    const goodputRaw = row.goodput;
    const goodput = goodputRaw === null || goodputRaw === undefined ? null : asNumber(goodputRaw);
    rows.push({
      hour,
      at: Date.parse(hour),
      closed: asCount(row.closed_total),
      goodput: goodput === null ? null : Math.min(1, Math.max(0, goodput)),
      // The host sends a JSON boolean; a numeric 1 from a future query is the same fact.
      jam: row.jam === true || (asNumber(row.jam) ?? 0) > 0 ? 1 : 0,
      lanes: asCount(row.max_concurrent_lanes),
    });
  }

  rows.sort((a, b) => a.at - b.at);
  return {
    hours: rows.map((row) => row.hour),
    closuresPerHour: rows.map((row) => row.closed),
    goodput: rows.map((row) => row.goodput),
    jam: rows.map((row) => row.jam),
    lanes: rows.map((row) => row.lanes),
    generatedAt,
  };
}

/**
 * `GET ${LOOP_API_URL}/telemetry`, with the stored bearer token.
 *
 * Both the URL and the token come from the deployment's environment, following the existing `LOOP_API_*` pattern — there is no second
 * secret store. Missing configuration, a refused token, a timeout and invalid JSON are four distinct states, and none of them returns a
 * payload that could be drawn as data.
 */
export async function readLoopTelemetry(env: NodeJS.ProcessEnv = process.env): Promise<LoopTelemetryRead> {
  const base = env.LOOP_API_URL?.trim();
  const token = env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { ok: false, reason: "not_configured" };

  let response: Response;
  try {
    response = await fetch(`${base.replace(/\/+$/, "")}${LOOP_TELEMETRY_PATH}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "unreachable" };
  }

  if (response.status === 401 || response.status === 403) return { ok: false, reason: "forbidden" };
  if (!response.ok) return { ok: false, reason: "unreachable" };

  let text: string;
  try {
    text = await response.text();
  } catch {
    return { ok: false, reason: "unreachable" };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { ok: false, reason: "unreachable" };

  const generatedAt = asIso((payload as Record<string, unknown>).generated_at);
  return {
    ok: true,
    body: payload as Record<string, unknown>,
    text,
    computedAt: generatedAt ?? new Date().toISOString(),
  };
}

/**
 * The scoped read token for non-browser callers (a check, a terminal, a future monitor).
 *
 * This is **not** a second identity system: the browser uses the existing SIWE session cookie, and only a caller that cannot hold a cookie
 * presents this token. It is compared as a SHA-256 digest so the comparison does not leak the token's length or prefix through timing.
 * No token configured means the credential is refused — the surface stays closed rather than opening when an env var is missing.
 */
export async function authorizeLoopReadToken(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const expected = env.LOOP_TELEMETRY_READ_TOKEN?.trim();
  if (!expected) return false;

  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const given = header.slice("Bearer ".length).trim();
  if (given === "") return false;

  return (await sha256(given)) === (await sha256(expected));
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
