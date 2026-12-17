import "server-only";

import PROFILE_PROJECTS from "../../public/profile-projects.json";
import {
  formatInteger,
  formatPercent,
  formatSpendUsd,
} from "@/lib/admin-format";
import { readTraffic, type TrafficData } from "@/lib/admin-traffic";
import { PAYEE_SWEEP } from "@/lib/payee-sweep";
import { SEASON } from "@/lib/season";
import { countRows, selectRowsStrict } from "@/lib/supabase";

/**
 * The property performance tab (#1175): every property's key numbers in one screen.
 *
 * Six properties, one row each, one link to each property's own screen. Three rules decide what
 * can appear in a row, and they are enforced in the data shape rather than only in the copy:
 *
 *  1. **A measurement or `not measured`.** A number is printed only when a source answered for it,
 *     with the as-of of that answer. A source that is absent, unreadable or not instrumented says
 *     `not measured` with the reason. It is never rendered as `0`.
 *  2. **A measured zero is a measurement; a missing one is not.** A readable table answering with
 *     no rows is `0` with its read time; a table that could not be read is `not measured`. A
 *     property with no measured number says `no measurement`, never `0`.
 *  3. **Every row carries an as-of.** `assertPropertyRowsCarryAsOf` runs when the view renders, and
 *     the test suite fails if a row (or a measured field on it) has no valid as-of.
 *
 * Instrumentation coverage counts only properties with at least one measured **number**. A state
 * string (e.g. the402pump's season state, mint402's profile state) is a fact and is shown, but it
 * is not a number and does not by itself make a property instrumented. That is why the total line
 * names what it counts: `N of 6 properties instrumented`.
 *
 * The sources are the ones the other admin tabs already use:
 *   - 402board.com: the committed payee sweep (`payee-sweep.generated.json`) — distinct payees and
 *     the share of swept hosts that named a readable payTo.
 *   - paystage.xyz: `readTraffic("7d")` for API events and npm downloads, plus `faucet_drips`.
 *   - vouchguard.app: `vouchguard_passes` rows; passes used is not instrumented because `events`
 *     carries no mandate serial (apps/hosted/src/rollup.ts).
 *   - intel402.xyz: `events` rows with tool prefix `intel402` and decision settled/pay.
 *   - the402pump.fun: committed season config + the clock for season state; no table records a
 *     launched endpoint yet, so that field is `not measured`.
 *   - mint402.xyz: `mint_requests` rows for minted listings; the published profile snapshot for
 *     the property's state.
 */

export const PROPERTY_PERFORMANCE_IDS = [
  "402board.com",
  "paystage.xyz",
  "vouchguard.app",
  "intel402.xyz",
  "the402pump.fun",
  "mint402.xyz",
] as const;

export type PropertyPerformanceId = (typeof PROPERTY_PERFORMANCE_IDS)[number];

export type SourceFailureReason =
  | "not_configured"
  | "no_service_key"
  | "forbidden"
  | "unreachable"
  | "too_large";

export type RowsRead<T> =
  | { ok: true; rows: T[] }
  | { ok: false; reason: SourceFailureReason };

export type CountRead =
  | { ok: true; count: number }
  | { ok: false; reason: SourceFailureReason };

export type PropertyMetricState = "measured" | "not_measured";

/**
 * A metric that is not measured because its source could not be read. The failure is printed once in
 * the tab's banner (`propertyAbsenceBanners`), and the metric itself only names its source, so the
 * same absence sentence never repeats in every field of every row (#1222).
 */
export interface PropertyMetricFailure {
  source: string;
  reason: SourceFailureReason;
  /** Optional source-specific sentence; defaults to the shared reason sentence. */
  detail?: string;
}

export interface PropertyPerformanceMetric {
  id: string;
  label: string;
  state: PropertyMetricState;
  /** Formatted measured value; null when not measured. */
  value: string | null;
  /** ISO timestamp the value describes; required for a measured metric. */
  asOf: string | null;
  /** Provenance when measured; the missing reason when not measured. */
  note: string;
  /** False for a state fact (e.g. "live"); a state fact is not a measured number. */
  numeric: boolean;
  /** Set when the metric is missing because a source read failed. */
  failure?: PropertyMetricFailure;
}

export interface PropertyPerformanceRow {
  domain: PropertyPerformanceId;
  /** The property's own screen — one link per row. */
  href: string;
  metrics: PropertyPerformanceMetric[];
  /** Row-level as-of. Always a valid ISO timestamp. */
  asOf: string;
  /** True when at least one numeric metric has a measured value. */
  instrumented: boolean;
}

export interface PropertyPerformanceData {
  readAt: string;
  rows: PropertyPerformanceRow[];
  instrumented: number;
  total: number;
  measuredNumbers: number;
  notMeasuredFields: number;
  coverageLine: string;
}

const PROPERTY_HREF: Record<PropertyPerformanceId, string> = {
  "402board.com": "https://402board.com/",
  "paystage.xyz": "https://paystage.xyz/",
  "vouchguard.app": "https://vouchguard.app/",
  "intel402.xyz": "https://intel402.xyz/",
  "the402pump.fun": "https://the402pump.fun/",
  "mint402.xyz": "https://mint402.xyz/",
};

const FAILURE_TEXT: Record<SourceFailureReason, string> = {
  not_configured: "the source is not configured on this deployment",
  no_service_key: "the source needs a service key the Worker does not have",
  forbidden: "the source refused the read (401/403)",
  unreachable: "the source did not answer",
  too_large: "the read exceeded its row cap",
};

function validIso(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

function newestIso<T>(rows: readonly T[], key: keyof T): string | null {
  let best = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const raw = row[key];
    if (typeof raw !== "string") continue;
    const at = Date.parse(raw);
    if (Number.isFinite(at) && at > best) best = at;
  }
  return Number.isFinite(best) ? new Date(best).toISOString() : null;
}

export function measuredMetric(input: {
  id: string;
  label: string;
  value: string;
  asOf: string;
  note: string;
  numeric?: boolean;
}): PropertyPerformanceMetric {
  return {
    id: input.id,
    label: input.label,
    state: "measured",
    value: input.value,
    asOf: validIso(input.asOf) ?? input.asOf,
    note: input.note,
    numeric: input.numeric ?? true,
  };
}

export function notMeasuredMetric(input: {
  id: string;
  label: string;
  reason: string;
  failure?: PropertyMetricFailure;
}): PropertyPerformanceMetric {
  return {
    id: input.id,
    label: input.label,
    state: "not_measured",
    value: null,
    asOf: null,
    note: input.reason,
    numeric: true,
    ...(input.failure ? { failure: input.failure } : {}),
  };
}

/** A field whose source failed: the metric names its source, and the sentence is hoisted into one banner. */
function failureMetric(input: {
  id: string;
  label: string;
  source: string;
  reason: SourceFailureReason;
  detail?: string;
}): PropertyPerformanceMetric {
  return notMeasuredMetric({
    id: input.id,
    label: input.label,
    reason: input.source,
    failure: { source: input.source, reason: input.reason, detail: input.detail },
  });
}

const SUPABASE_TABLES = new Set(["events", "faucet_drips", "vouchguard_passes", "mint_requests"]);

export interface PropertyAbsenceBanner {
  source: string;
  what: string;
  sentence: string;
  sources: string[];
  fields: string[];
}

/**
 * One banner per distinct absence sentence: every failed metric contributes its source and field,
 * so a missing Supabase key reads as one banner naming the four tables and the fields they power,
 * not the same sentence six times down six property rows.
 */
export function propertyAbsenceBanners(rows: readonly PropertyPerformanceRow[]): PropertyAbsenceBanner[] {
  const groups = new Map<string, { sources: string[]; fields: string[] }>();
  for (const row of rows) {
    for (const metric of row.metrics) {
      const failure = metric.failure;
      if (!failure) continue;
      const sentence = failure.detail ?? FAILURE_TEXT[failure.reason] ?? FAILURE_TEXT.unreachable;
      const group = groups.get(sentence) ?? { sources: [], fields: [] };
      if (!group.sources.includes(failure.source)) group.sources.push(failure.source);
      const field = metric.label;
      if (!group.fields.includes(field)) group.fields.push(field);
      groups.set(sentence, group);
    }
  }
  return [...groups.entries()].map(([sentence, group]) => {
    const supabaseOnly = group.sources.every((source) => SUPABASE_TABLES.has(source));
    const source = supabaseOnly
      ? `Supabase · ${group.sources.join(", ")}`
      : group.sources.join(", ");
    const fieldText =
      group.fields.length <= 2
        ? group.fields.join(" and ")
        : `${group.fields.slice(0, -1).join(", ")} and ${group.fields[group.fields.length - 1]}`;
    const what = `${sentence}. ${fieldText} ${group.fields.length === 1 ? "is" : "are"} not measured; the coverage count excludes ${group.fields.length === 1 ? "it" : "them"}.`;
    return { source, what, sentence, sources: group.sources, fields: group.fields };
  });
}

/** Build a row and derive its as-of and instrumented flag from its fields. */
export function makePropertyRow(
  domain: PropertyPerformanceId,
  metrics: PropertyPerformanceMetric[],
  readAt: string,
): PropertyPerformanceRow {
  const measured = metrics.filter((metric) => metric.state === "measured" && metric.asOf !== null);
  const times = measured.map((metric) => Date.parse(metric.asOf as string)).filter(Number.isFinite);
  const asOf = times.length > 0 ? new Date(Math.max(...times)).toISOString() : readAt;
  const instrumented = metrics.some(
    (metric) => metric.state === "measured" && metric.numeric && metric.asOf !== null && metric.value !== null,
  );
  return { domain, href: PROPERTY_HREF[domain], metrics, asOf, instrumented };
}

export function assemblePropertyPerformance(
  rows: PropertyPerformanceRow[],
  readAt: string,
): PropertyPerformanceData {
  const instrumented = rows.filter((row) => row.instrumented).length;
  const measuredNumbers = rows.reduce(
    (sum, row) => sum + row.metrics.filter((metric) => metric.state === "measured" && metric.numeric).length,
    0,
  );
  const notMeasuredFields = rows.reduce(
    (sum, row) => sum + row.metrics.filter((metric) => metric.state === "not_measured").length,
    0,
  );
  return {
    readAt,
    rows,
    instrumented,
    total: rows.length,
    measuredNumbers,
    notMeasuredFields,
    coverageLine: `${instrumented} of ${rows.length} properties instrumented`,
  };
}

/**
 * The as-of contract, as a list of problems. Empty means every property row and every measured
 * field carries a readable timestamp; a row without one is a failure, not a formatting nit.
 */
export function propertyRowProblems(rows: readonly PropertyPerformanceRow[]): string[] {
  const problems: string[] = [];
  for (const row of rows) {
    if (!row.asOf || !Number.isFinite(Date.parse(row.asOf))) {
      problems.push(`${row.domain}: rendered without an as-of`);
    }
    for (const metric of row.metrics) {
      if (metric.state === "measured") {
        if (!metric.asOf || !Number.isFinite(Date.parse(metric.asOf))) {
          problems.push(`${row.domain}/${metric.id}: measured value without an as-of`);
        }
        if (metric.value === null || metric.value === "") {
          problems.push(`${row.domain}/${metric.id}: measured metric without a value`);
        }
      } else if (metric.value !== null) {
        problems.push(`${row.domain}/${metric.id}: not measured but carries a value`);
      }
    }
  }
  return problems;
}

/** Throw rather than render a property row without its as-of. Called by the view. */
export function assertPropertyRowsCarryAsOf(rows: readonly PropertyPerformanceRow[]): void {
  const problems = propertyRowProblems(rows);
  if (problems.length > 0) {
    throw new Error(`property performance: ${problems.join("; ")}`);
  }
}

/**
 * Check the rendered markup for rows without an as-of. Exported so a test can fail a row that
 * renders without `data-as-of` — the HTML contract, not only the data shape.
 */
export function asOfProblemsFromMarkup(html: string, domains: readonly string[] = PROPERTY_PERFORMANCE_IDS): string[] {
  const problems: string[] = [];
  for (const domain of domains) {
    const escaped = domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`<[a-z]+[^>]*\\bdata-property="${escaped}"[^>]*>`).exec(html);
    if (!match) {
      problems.push(`${domain}: no property row in the render`);
      continue;
    }
    const asOf = /\bdata-as-of="([^"]*)"/.exec(match[0])?.[1] ?? "";
    if (!asOf || !Number.isFinite(Date.parse(asOf))) {
      problems.push(`${domain}: rendered without an as-of`);
    }
  }
  return problems;
}

/* ── per-property row builders ─────────────────────────────────────────────────────────────────── */

export function boardRow(readAt: string): PropertyPerformanceRow {
  const summary = PAYEE_SWEEP.summary;
  const sweepDate = PAYEE_SWEEP.sweepDate;
  const asOf =
    validIso(PAYEE_SWEEP.sweepWindow?.finishedAt) ?? validIso(PAYEE_SWEEP.at) ?? readAt;
  const share = summary.hostsSwept > 0 ? summary.hostsWithPayTo / summary.hostsSwept : null;
  const metrics: PropertyPerformanceMetric[] = [
    measuredMetric({
      id: "sellers",
      label: "sellers",
      value: formatInteger(summary.distinctPayees),
      asOf,
      note: `distinct payTo addresses · payee sweep ${sweepDate}`,
    }),
    share === null
      ? notMeasuredMetric({
          id: "addressable",
          label: "addressable share",
          reason: "the payee sweep records no swept-host denominator",
        })
      : measuredMetric({
          id: "addressable",
          label: "addressable share",
          value: formatPercent(share, 1),
          asOf,
          note: `${formatInteger(summary.hostsWithPayTo)} of ${formatInteger(summary.hostsSwept)} hosts named a payTo`,
        }),
  ];
  return makePropertyRow("402board.com", metrics, readAt);
}

export function paystageRow(
  readAt: string,
  traffic: TrafficData | null,
  faucet: RowsRead<{ created_at?: string }>,
): PropertyPerformanceRow {
  const trafficState = traffic?.read.state ?? "unreachable";
  const apiMetric: PropertyPerformanceMetric =
    trafficState === "ok"
      ? measuredMetric({
          id: "api_calls",
          label: "API calls · 7d",
          value: formatInteger(traffic?.total ?? 0),
          asOf: validIso(traffic?.read.asOf) ?? readAt,
          note: "all events rows, 7 days, all four provenance labels",
        })
      : failureMetric({
          id: "api_calls",
          label: "API calls · 7d",
          source: "events",
          reason: trafficState,
        });

  const downloads = traffic?.downloads ?? null;
  const npmMetric: PropertyPerformanceMetric =
    downloads && downloads.measured > 0 && downloads.totalRaw !== null
      ? measuredMetric({
          id: "npm_installs",
          label: "npm installs · 7d",
          value: formatInteger(downloads.totalRaw),
          asOf: validIso(downloads.readAt) ?? readAt,
          note: `includes our own CI; ${downloads.measured} of ${downloads.packages.length} packages answered`,
        })
      : failureMetric({
          id: "npm_installs",
          label: "npm installs · 7d",
          source: "npm downloads",
          reason: "unreachable",
          detail: downloads
            ? downloads.unreachable > 0
              ? `npm downloads: ${downloads.unreachable} of ${downloads.packages.length} package reads failed and none answered`
              : "npm downloads: no package returned a download count"
            : `${FAILURE_TEXT.unreachable} (npm downloads)`,
        });

  const dripMetric: PropertyPerformanceMetric = faucet.ok
    ? measuredMetric({
        id: "faucet_drips",
        label: "faucet drips",
        value: formatInteger(faucet.rows.length),
        asOf: newestIso(faucet.rows, "created_at") ?? readAt,
        note:
          faucet.rows.length >= 5000
            ? "first 5,000 faucet_drips rows (read cap; count is a floor)"
            : "testnet drips recorded in faucet_drips",
      })
    : failureMetric({
        id: "faucet_drips",
        label: "faucet drips",
        source: "faucet_drips",
        reason: faucet.reason,
      });

  return makePropertyRow("paystage.xyz", [npmMetric, dripMetric, apiMetric], readAt);
}

export function vouchguardRow(
  readAt: string,
  count: CountRead,
  latest: RowsRead<{ created_at?: string }>,
): PropertyPerformanceRow {
  const issued: PropertyPerformanceMetric = count.ok
    ? measuredMetric({
        id: "passes_issued",
        label: "passes issued",
        value: formatInteger(count.count),
        asOf: (latest.ok ? newestIso(latest.rows, "created_at") : null) ?? readAt,
        note: "rows in vouchguard_passes (service role)",
      })
    : failureMetric({
        id: "passes_issued",
        label: "passes issued",
        source: "vouchguard_passes",
        reason: count.reason,
      });

  const used = notMeasuredMetric({
    id: "passes_used",
    label: "passes used",
    reason: "events has no serial to join a pass use to a pass row",
  });

  return makePropertyRow("vouchguard.app", [issued, used], readAt);
}

interface Intel402EventRow {
  ts?: string | null;
  tool?: string | null;
  decision?: string | null;
  amount_usdc?: string | number | null;
}

export function intel402Row(
  readAt: string,
  events: RowsRead<Intel402EventRow>,
): PropertyPerformanceRow {
  if (!events.ok) {
    return makePropertyRow(
      "intel402.xyz",
      [
        failureMetric({ id: "paid_calls", label: "paid calls", source: "events", reason: events.reason }),
        failureMetric({ id: "revenue", label: "revenue", source: "events", reason: events.reason }),
      ],
      readAt,
    );
  }

  const rows = events.rows.filter((row) => {
    const tool = typeof row.tool === "string" ? row.tool.trim().toLowerCase() : "";
    if (!tool.startsWith("intel402")) return false;
    return row.decision === "settled" || row.decision === "pay";
  });
  let revenue = 0;
  for (const row of rows) {
    const raw = typeof row.amount_usdc === "string" ? Number(row.amount_usdc) : row.amount_usdc;
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) revenue += raw;
  }
  const asOf = newestIso(rows, "ts") ?? readAt;
  return makePropertyRow(
    "intel402.xyz",
    [
      measuredMetric({
        id: "paid_calls",
        label: "paid calls",
        value: formatInteger(rows.length),
        asOf,
        note: "settled/pay rows, tool prefix intel402; free excluded",
      }),
      measuredMetric({
        id: "revenue",
        label: "revenue",
        value: formatSpendUsd(revenue),
        asOf,
        note: "sum of amount_usdc on those rows",
      }),
    ],
    readAt,
  );
}

export function pumpRow(readAt: string, now: number): PropertyPerformanceRow {
  const startsAt = Date.parse(SEASON.startsOn);
  const endsAt = startsAt + SEASON.lengthDays * 86_400_000;
  const status = !Number.isFinite(startsAt)
    ? "unknown"
    : now < startsAt
      ? "upcoming"
      : now >= endsAt
        ? "ended"
        : "live";
  const startsOn = SEASON.startsOn.slice(0, 10);
  const endsOn = Number.isFinite(endsAt) ? new Date(endsAt).toISOString().slice(0, 10) : "unknown";
  return makePropertyRow(
    "the402pump.fun",
    [
      notMeasuredMetric({
        id: "endpoints_launched",
        label: "endpoints launched",
        reason: "not instrumented: no launch table exists",
      }),
      measuredMetric({
        id: "season_state",
        label: "season state",
        value: `${SEASON.name} · ${status}`,
        asOf: readAt,
        note: `${startsOn} to ${endsOn} UTC · points only, no prize pool`,
        numeric: false,
      }),
    ],
    readAt,
  );
}

interface MintProfileShape {
  generatedAt?: unknown;
  properties?: unknown;
}

function mintProfileState(readAt: string): PropertyPerformanceMetric {
  const profile = PROFILE_PROJECTS as MintProfileShape;
  const items = Array.isArray(profile.properties) ? profile.properties : [];
  const entry = items.find(
    (item): item is { domain?: unknown; state?: unknown } =>
      Boolean(item) && typeof item === "object" && (item as { domain?: unknown }).domain === "mint402.xyz",
  );
  const state = typeof entry?.state === "string" && entry.state.trim() !== "" ? entry.state.trim() : null;
  if (!state) {
    return notMeasuredMetric({
      id: "state",
      label: "state",
      reason: "mint402.xyz is absent from the published profile-projects snapshot",
    });
  }
  return measuredMetric({
    id: "state",
    label: "state",
    value: state,
    asOf: validIso(profile.generatedAt) ?? readAt,
    note: "profile-projects.json snapshot",
    numeric: false,
  });
}

export function mint402Row(
  readAt: string,
  count: CountRead,
  latest: RowsRead<{ created_at?: string }>,
): PropertyPerformanceRow {
  const listings: PropertyPerformanceMetric = count.ok
    ? measuredMetric({
        id: "listings",
        label: "listings",
        value: formatInteger(count.count),
        asOf: (latest.ok ? newestIso(latest.rows, "created_at") : null) ?? readAt,
        note: "mint_requests rows (one per minted listing)",
      })
    : failureMetric({
        id: "listings",
        label: "listings",
        source: "mint_requests",
        reason: count.reason,
      });

  return makePropertyRow("mint402.xyz", [listings, mintProfileState(readAt)], readAt);
}

/* ── the live reader ───────────────────────────────────────────────────────────────────────────── */

const FAUCET_CAP = 5_000;
const INTEL402_EVENT_CAP = 1_000;

export async function readPropertyPerformance(
  now: number = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<PropertyPerformanceData> {
  const readAt = new Date(now).toISOString();

  const [traffic, faucet, vouchCount, vouchLatest, intelEvents, mintCount, mintLatest] = await Promise.all([
    readTraffic("7d", now, fetchImpl).catch(() => null),
    selectRowsStrict<{ created_at?: string }>(
      "faucet_drips",
      `select=created_at&order=created_at.desc&limit=${FAUCET_CAP}`,
    ),
    countRows("vouchguard_passes", "id=not.is.null"),
    selectRowsStrict<{ created_at?: string }>(
      "vouchguard_passes",
      "select=created_at&order=created_at.desc&limit=1",
    ),
    selectRowsStrict<Intel402EventRow>(
      "events",
      "select=ts,tool,decision,amount_usdc&tool=like.intel402*&decision=in.(settled,pay)" +
        `&order=ts.desc&limit=${INTEL402_EVENT_CAP}`,
    ),
    countRows("mint_requests", "id=not.is.null"),
    selectRowsStrict<{ created_at?: string }>(
      "mint_requests",
      "select=created_at&order=created_at.desc&limit=1",
    ),
  ]);

  const rows = [
    boardRow(readAt),
    paystageRow(readAt, traffic, faucet),
    vouchguardRow(readAt, vouchCount, vouchLatest),
    intel402Row(readAt, intelEvents),
    pumpRow(readAt, now),
    mint402Row(readAt, mintCount, mintLatest),
  ];
  return assemblePropertyPerformance(rows, readAt);
}
