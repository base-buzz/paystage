import "server-only";

import { countRows, selectRowsStrict } from "@/lib/supabase";
import { asAmount, asCount } from "@/lib/numeric";
import type { TabId } from "@/lib/tabs";
import { emptyProvenanceCounts, normalizeSource, type ProvenanceLabel } from "@/lib/provenance";

/**
 * The dashboard's opening question and its four numbers, from one server-side read.
 *
 * The plan (`docs/plan/admin-dashboard-v2.md` §8.1) asks for a single BFF payload so a stat row cannot
 * mix a PostgREST token with a loop-API token and two failure modes per card. This module is the read
 * behind `GET /api/admin/overview`, and the page imports the same function rather than fetching itself.
 *
 * Two rules decide the shape of everything below:
 *
 *   1. **A value that was not read is `null`, never `0`.** A zero is a measurement; a blank with a note
 *      is the truth about a deployment that has no loop API. The cards render `—` for null.
 *   2. **The banner is derived from real reads.** If the incidents, live-pages or loop reads fail, the
 *      status is `unknown` with the reason — never `ok`. `ok` means every source answered and nothing
 *      tripped.
 *
 * **Why this reads rows instead of asking PostgREST to aggregate.** The aggregate syntax this plan
 * preferred (`select=ts::date,count()`) answers `PGRST123: Use of aggregate functions is not allowed`
 * on the deployed REST surface. The fallback the plan also allows is used instead: a narrow select over
 * a bounded range, paginated at PostgREST's 1,000-row cap, grouped here. The query asks only for the
 * three decisions the cards need, so a 30-day window reads ~3.9k rows across both the current and the
 * previous window — not the 25k event rows behind them, and not one row of the 402 noise.
 *
 * The daily series is bucketed in UTC. A 24h window uses 24 hourly buckets because one daily value is
 * not a sparkline; 7d and 30d use one bucket per day.
 */

export const OVERVIEW_WINDOWS = ["24h", "7d", "30d"] as const;
export type OverviewWindow = (typeof OVERVIEW_WINDOWS)[number];

const HOUR_MS = 60 * 60 * 1_000;
const WINDOW_MS: Record<OverviewWindow, number> = {
  "24h": 24 * HOUR_MS,
  "7d": 7 * 24 * HOUR_MS,
  "30d": 30 * 24 * HOUR_MS,
};

export const DEFAULT_OVERVIEW_WINDOW: OverviewWindow = "24h";

/** The funnel's three decisions. `settled` carries the money; `pay` is the guard's approval; `do_not_pay` is the refusal. */
const EVENT_DECISIONS = "(settled,pay,do_not_pay)";
const EVENT_PAGE_SIZE = 1_000;
/**
 * A guard against a runaway range, not a normal ceiling. 60 days of the three decisions measured 3,855 rows
 * on 2026-12-12; the cap is far above that. Hitting it is a named failure, never a truncated total.
 */
const MAX_EVENT_ROWS = 20_000;

export type ReadFailureReason = "not_configured" | "no_service_key" | "forbidden" | "unreachable" | "too_large";

export type ReadState<T> =
  | { ok: true; value: T; computedAt: string | null }
  | { ok: false; reason: ReadFailureReason };

export interface EventRow {
  ts: string;
  decision: string | null;
  /** Selected `amount_usdc::text`; the decoder owns the conversion. */
  amount_usdc: string | null;
  /** `events.source`; optional so older fixtures can omit it and normalise to unknown-agent. */
  source?: string | null;
}

export interface LoopHour {
  hour: string;
  closed_total: number;
  jam: number;
}

export interface LoopTelemetry {
  generated_at: string | null;
  hours: LoopHour[];
}

export interface LivePageRow {
  surface: string;
  last_seen_at: string | null;
  calls_7d: number | null;
}

/** The shape `live_pages` actually returns once `calls_7d` is selected `::text`. */
interface LivePageDbRow {
  surface: string | null;
  last_seen_at: string | null;
  calls_7d: string | null;
  /** The materialized view carries the refresh timestamp inside the same query (host queue, 2026-12-12). */
  computed_at?: string | null;
}

/** Why the banner is up, not just that it is: the responder acts on this class. */
export type AttentionClass = "config_missing" | "source_stale" | "true_quiet" | "incident";

export interface AttentionReason {
  /** Stable dedupe key: one response per key, never two rows for the same surface. */
  key: string;
  class: AttentionClass;
  /** The exact line the banner shows. */
  message: string;
  /** The quiet surface, when the reason is `true_quiet`. */
  surface?: string;
  /** Calls in the prior 7 days, when the reason is `true_quiet`. */
  calls_7d?: number;
  /** The live-pages as-of date for a stale-view reason. */
  asOf?: string | null;
}

export interface Fire {
  status: "ok" | "attention" | "unknown";
  reasons: string[];
  /** One entry per reason, classified for the responder (#1848). */
  attention: AttentionReason[];
}

/** A view older than this cannot support a "quiet surface" claim. */
export const LIVE_PAGES_MAX_AGE_MS = 26 * HOUR_MS;
/** A surface with fewer calls than this in the prior 7 days is noise, not a quiet surface. */
export const QUIET_SURFACE_MIN_CALLS = 5;
/** `coalesce(demand_host,'unknown')` is "no demand_host recorded", never a surface. */
export const UNKNOWN_SURFACE = "unknown";

export interface KpiProvenance {
  kind: "count" | "usdc";
  values: Record<ProvenanceLabel, number>;
}

export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  delta_pct: number | null;
  series: number[];
  source: string;
  computed_at: string | null;
  /** Records the figure was computed from in the current window; null when the source did not answer. */
  n: number | null;
  note?: string;
  /** The four-label provenance split a money figure must print beside its value. */
  provenance?: KpiProvenance;
}

export interface ZeroState {
  key: string;
  label: string;
  count: number;
  caption: string;
}

export interface OverviewPayload {
  window: OverviewWindow;
  generated_at: string;
  fire: Fire;
  kpis: Kpi[];
  zero_states: ZeroState[];
}

export interface WindowBounds {
  start: number;
  end: number;
  previousStart: number;
  previousEnd: number;
}

/** Unknown and absent windows both mean the default; the endpoint is a dashboard control, not an API contract to fail. */
export function parseWindow(raw: string | null | undefined): OverviewWindow {
  return raw === "24h" || raw === "7d" || raw === "30d" ? raw : DEFAULT_OVERVIEW_WINDOW;
}

/** The founder questions are seven-day questions; Traffic and Money default to 7d when no window is in the URL. */
const SEVEN_DAY_TABS: ReadonlySet<TabId> = new Set(["traffic", "money"]);

export function resolveDashboardWindow(
  tab: TabId,
  raw: string | string[] | null | undefined,
): OverviewWindow {
  if (typeof raw === "string") return parseWindow(raw);
  return SEVEN_DAY_TABS.has(tab) ? "7d" : DEFAULT_OVERVIEW_WINDOW;
}

export function windowBounds(window: OverviewWindow, now: number = Date.now()): WindowBounds {
  const span = WINDOW_MS[window];
  const end = now;
  const start = end - span;
  return { start, end, previousStart: start - span, previousEnd: start };
}

export function bucketCount(window: OverviewWindow): number {
  return window === "24h" ? 24 : window === "7d" ? 7 : 30;
}

/** One bucket of a window's time series, with a stable key and reader-locale label. */
export interface SeriesBucket {
  /** Stable key: `YYYY-MM-DD` for 7d/30d, `YYYY-MM-DD HH:00 UTC` for 24h. */
  key: string;
  /** Locale label shown on the chart axis. */
  label: string;
  start: number;
  end: number;
}

/**
 * The same bucket arithmetic `summariseEvents` uses, exposed for every chart on `/charts`.
 *
 * A window is divided into equal buckets: 24 hourly for `24h`, 7 daily for `7d`, 30 daily for `30d`.
 * The label is the bucket's UTC end, formatted in the reader's locale — the same UTC-day convention Spend's
 * bars use. One helper, so a chart and the dashboard's reader cannot disagree about which bucket a row lands in.
 */
export function seriesBuckets(
  window: OverviewWindow,
  now: number,
  count: number = bucketCount(window),
): SeriesBucket[] {
  const bounds = windowBounds(window, now);
  const width = (bounds.end - bounds.start) / count;
  const dayFmt = new Intl.DateTimeFormat("en-NZ", { month: "short", day: "2-digit", timeZone: "UTC" });
  const hourFmt = new Intl.DateTimeFormat("en-NZ", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
  return Array.from({ length: count }, (_, index) => {
    const start = bounds.start + index * width;
    const end = bounds.start + (index + 1) * width;
    if (window === "24h") {
      const d = new Date(end);
      return {
        key: `${d.toISOString().slice(0, 13).replace("T", " ")}:00 UTC`,
        label: `${hourFmt.format(d)} UTC`,
        start,
        end,
      };
    }
    const d = new Date(end);
    return { key: d.toISOString().slice(0, 10), label: dayFmt.format(d), start, end };
  });
}

/** The bucket a timestamp belongs to, or -1 when it falls outside the window. */
export function bucketIndexFor(at: number, buckets: readonly SeriesBucket[]): number {
  if (!Number.isFinite(at) || buckets.length === 0) return -1;
  const index = buckets.findIndex((bucket) => at >= bucket.start && at < bucket.end);
  if (index >= 0) return index;
  // A timestamp equal to the final boundary belongs to the last bucket, not nowhere.
  if (at === buckets[buckets.length - 1]!.end) return buckets.length - 1;
  return -1;
}

/** A percentage needs a previous measurement. No previous value is `null`, not `100%` or `Infinity`. */
export function deltaPct(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1_000) / 10;
}

function roundSix(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function amountOf(row: EventRow): number | null {
  return asAmount(row.amount_usdc);
}

function timestampOf(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface EventSummary {
  totals: { paidCalls: number; usdcSettled: number; refusals: number };
  previous: { paidCalls: number; usdcSettled: number; refusals: number };
  series: { paidCalls: number[]; usdcSettled: number[]; refusals: number[] };
  /** Rows in each window, the sample size behind the totals (not the sum of the three decisions). */
  n: { current: number; previous: number };
  provenance: {
    paidCalls: Record<ProvenanceLabel, number>;
    usdcSettled: Record<ProvenanceLabel, number>;
  };
}

/** The pure grouping behind the three event cards. Exported so the window and bucket arithmetic can be tested without a database. */
export function summariseEvents(rows: EventRow[], window: OverviewWindow, bounds: WindowBounds): EventSummary {
  const count = bucketCount(window);
  const width = (bounds.end - bounds.start) / count;
  const totals = { paidCalls: 0, usdcSettled: 0, refusals: 0 };
  const previous = { paidCalls: 0, usdcSettled: 0, refusals: 0 };
  const n = { current: 0, previous: 0 };
  const series = {
    paidCalls: Array.from({ length: count }, () => 0),
    usdcSettled: Array.from({ length: count }, () => 0),
    refusals: Array.from({ length: count }, () => 0),
  };
  const provenance = {
    paidCalls: emptyProvenanceCounts(),
    usdcSettled: emptyProvenanceCounts(),
  };

  for (const row of rows) {
    const at = timestampOf(row.ts);
    if (at === null) continue;
    const inCurrent = at >= bounds.start && at < bounds.end;
    const inPrevious = at >= bounds.previousStart && at < bounds.previousEnd;
    if (!inCurrent && !inPrevious) continue;

    if (inCurrent) n.current += 1;
    else n.previous += 1;

    const decision = (row.decision ?? "").trim();
    const money = amountOf(row);
    const bucket = inCurrent ? Math.min(count - 1, Math.max(0, Math.floor((at - bounds.start) / width))) : null;

    if (decision === "pay") {
      if (inCurrent) {
        totals.paidCalls += 1;
        series.paidCalls[bucket as number] += 1;
        provenance.paidCalls[normalizeSource(row.source)] += 1;
      } else {
        previous.paidCalls += 1;
      }
    } else if (decision === "settled") {
      /* An unreadable amount is not a zero: it is left out of the sum rather than flattering it. */
      if (money === null) continue;
      if (inCurrent) {
        totals.usdcSettled += money;
        series.usdcSettled[bucket as number] += money;
        provenance.usdcSettled[normalizeSource(row.source)] = roundSix(
          provenance.usdcSettled[normalizeSource(row.source)] + money,
        );
      } else {
        previous.usdcSettled += money;
      }
    } else if (decision === "do_not_pay") {
      if (inCurrent) {
        totals.refusals += 1;
        series.refusals[bucket as number] += 1;
      } else {
        previous.refusals += 1;
      }
    }
  }

  totals.usdcSettled = roundSix(totals.usdcSettled);
  previous.usdcSettled = roundSix(previous.usdcSettled);
  series.usdcSettled = series.usdcSettled.map(roundSix);
  for (const label of Object.keys(provenance.usdcSettled) as ProvenanceLabel[]) {
    provenance.usdcSettled[label] = roundSix(provenance.usdcSettled[label]);
  }
  return { totals, previous, series, n, provenance };
}

function eventFailureNote(reason: ReadFailureReason): string {
  switch (reason) {
    case "not_configured":
      return "events table not configured";
    case "no_service_key":
      return "events table needs a service key";
    case "forbidden":
      return "events table refused the read";
    case "too_large":
      return `events read exceeded ${MAX_EVENT_ROWS.toLocaleString("en-NZ")} rows`;
    case "unreachable":
      return "events table unreachable";
  }
}

function emptyKpi(key: string, label: string, source: string, note: string): Kpi {
  return { key, label, value: null, delta_pct: null, series: [], source, computed_at: null, n: null, note };
}

function eventKpis(state: ReadState<EventRow[]>, window: OverviewWindow, bounds: WindowBounds): Kpi[] {
  if (!state.ok) {
    const note = eventFailureNote(state.reason);
    return [
      emptyKpi("paid_calls", "Paid calls", "events", note),
      emptyKpi("usdc_settled", "USDC settled", "events", note),
      emptyKpi("guard_refusals", "Guard refusals", "events", note),
    ];
  }

  const summary = summariseEvents(state.value, window, bounds);
  return [
    {
      key: "paid_calls",
      label: "Paid calls",
      value: summary.totals.paidCalls,
      delta_pct: deltaPct(summary.totals.paidCalls, summary.previous.paidCalls),
      series: summary.series.paidCalls,
      source: "events",
      computed_at: state.computedAt,
      n: summary.n.current,
      provenance: { kind: "count", values: summary.provenance.paidCalls },
    },
    {
      key: "usdc_settled",
      label: "USDC settled",
      value: summary.totals.usdcSettled,
      delta_pct: deltaPct(summary.totals.usdcSettled, summary.previous.usdcSettled),
      series: summary.series.usdcSettled,
      source: "events",
      computed_at: state.computedAt,
      n: summary.n.current,
      provenance: { kind: "usdc", values: summary.provenance.usdcSettled },
    },
    {
      key: "guard_refusals",
      label: "Guard refusals",
      value: summary.totals.refusals,
      delta_pct: deltaPct(summary.totals.refusals, summary.previous.refusals),
      series: summary.series.refusals,
      source: "events",
      computed_at: state.computedAt,
      n: summary.n.current,
    },
  ];
}

function loopFailureNote(reason: ReadFailureReason): string {
  // The one sentence the cards must carry verbatim when the loop API is unset (the normal CI case).
  if (reason === "not_configured") return "loop API not configured";
  if (reason === "no_service_key") return "loop API needs a token";
  if (reason === "forbidden") return "loop API refused the token";
  if (reason === "too_large") return "loop API returned too much data";
  return "loop API unreachable";
}

function loopKpi(state: ReadState<LoopTelemetry>, window: OverviewWindow, bounds: WindowBounds): Kpi {
  if (!state.ok) {
    return emptyKpi("loop_closures", "Loop closures", "loop.telemetry", loopFailureNote(state.reason));
  }

  const hours = state.value.hours
    .map((hour) => {
      const at = timestampOf(hour.hour);
      return at === null ? null : { at, ...hour };
    })
    .filter((hour): hour is LoopHour & { at: number } => hour !== null);

  const current = hours
    .filter((hour) => hour.at >= bounds.start && hour.at < bounds.end)
    .sort((a, b) => a.at - b.at);
  const previous = hours.filter((hour) => hour.at >= bounds.previousStart && hour.at < bounds.start);
  const value = current.reduce((sum, hour) => sum + hour.closed_total, 0);
  const previousValue = previous.reduce((sum, hour) => sum + hour.closed_total, 0);

  const notes: string[] = [];
  if (hours.length === 0) {
    notes.push("loop API returned no hourly rows");
  } else {
    const earliest = Math.min(...hours.map((hour) => hour.at));
    if (earliest > bounds.start) {
      const covered = Math.max(1, Math.round((bounds.end - earliest) / HOUR_MS));
      notes.push(`loop API reports only the last ${covered}h of this ${window} window`);
    }
  }
  if (previous.length === 0) notes.push(`no previous ${window} in the loop API`);

  return {
    key: "loop_closures",
    label: "Loop closures",
    value,
    delta_pct: previous.length > 0 ? deltaPct(value, previousValue) : null,
    // Hourly values the API actually reported, ascending. Missing hours are not drawn as zero closures.
    series: current.map((hour) => hour.closed_total),
    source: "loop.telemetry",
    computed_at: state.value.generated_at ?? state.computedAt,
    n: current.length,
    ...(notes.length > 0 ? { note: notes.join("; ") } : {}),
  };
}

function sourceFailure(surface: "incidents" | "live pages" | "loop", reason: ReadFailureReason): string {
  if (surface === "loop") {
    return reason === "not_configured" ? "the loop API is not configured" : "the loop API could not be read";
  }
  if (reason === "not_configured") return `the ${surface} source is not configured`;
  if (reason === "no_service_key") return `the ${surface} source needs a service key`;
  if (reason === "forbidden") return `the ${surface} source refused the read`;
  if (reason === "too_large") return `the ${surface} source returned too much data`;
  return `the ${surface} source could not be read`;
}

export interface FireInput {
  now: number;
  bounds: WindowBounds;
  incidents: ReadState<number>;
  livePages: ReadState<LivePageRow[]>;
  loop: ReadState<LoopTelemetry>;
}

/**
 * The banner. Three derivations, each one a fact read from a source, not a decoration:
 *
 *   - an open incident;
 *   - a surface that had traffic in the prior 7 days but has not been seen for over 24h;
 *   - any loop hour in the window with `jam > 0`.
 *
 * A failed source is `unknown` unless another source already proves `attention`; in that case the known
 * fire is reported and the unchecked source is named in the reasons. `ok` requires every source to answer.
 *
 * The quiet-surface list is only a fact when the materialized view itself is fresh. `live_pages` carries
 * `computed_at` inside the view, so the alert reads its own age from the same query; older than 26h it
 * reports `source stale — as of <date>` and names no host. `unknown` is not a surface (it is events with
 * no `demand_host`) and a host under the calls floor is noise, so neither can "go quiet".
 *
 * Every reason is also classified into `attention[]` so the responder (#1848) can map exactly one of
 * row / job / cos message onto it. A reason and its classified entry are produced together, so they
 * cannot disagree.
 */
export function deriveFire(input: FireInput): Fire {
  const attention: AttentionReason[] = [];
  const reasons: string[] = [];
  let knownFire = 0;

  const add = (reason: AttentionReason, isKnownFire = true) => {
    attention.push(reason);
    reasons.push(reason.message);
    if (isKnownFire) knownFire += 1;
  };

  if (input.incidents.ok) {
    if (input.incidents.value > 0) {
      const n = input.incidents.value;
      add({
        key: `incident:open:${n}`,
        class: "incident",
        message: `${n} open incident${n === 1 ? "" : "s"}`,
      });
    }
  } else {
    add(
      {
        key: "incident:incidents_read",
        class: input.incidents.reason === "not_configured" || input.incidents.reason === "no_service_key" ? "config_missing" : "incident",
        message: sourceFailure("incidents", input.incidents.reason),
      },
      false,
    );
  }

  if (input.livePages.ok) {
    const computedAt = timestampOf(input.livePages.computedAt);
    const asOf = computedAt === null ? null : new Date(computedAt).toISOString().slice(0, 10);
    const viewStale = computedAt === null || input.now - computedAt >= LIVE_PAGES_MAX_AGE_MS;
    if (viewStale) {
      add({
        key: "source_stale:live_pages",
        class: "source_stale",
        message: `live pages source stale — as of ${asOf ?? "unknown"}`,
        asOf,
      });
    } else {
      const quiet = input.livePages.value
        .filter((page) => {
          const surface = (page.surface ?? "").trim();
          if (!surface || surface.toLowerCase() === UNKNOWN_SURFACE) return false;
          const calls = typeof page.calls_7d === "number" && Number.isFinite(page.calls_7d) ? page.calls_7d : 0;
          if (calls < QUIET_SURFACE_MIN_CALLS) return false;
          const seen = timestampOf(page.last_seen_at);
          if (seen === null) return false;
          return seen < input.now - 24 * HOUR_MS;
        })
        // The noisiest quiet surfaces are the ones with the most to lose: name the busy ones first.
        .sort((a, b) => (b.calls_7d ?? 0) - (a.calls_7d ?? 0));
      // Every quiet surface becomes a classified reason (the responder files one row per surface);
      // the banner names only the three busiest and then a count, so the page stays readable.
      for (const [index, page] of quiet.entries()) {
        const surface = (page.surface ?? "").trim();
        const calls = page.calls_7d ?? 0;
        const entry: AttentionReason = {
          key: `true_quiet:${surface}`,
          class: "true_quiet",
          surface,
          calls_7d: calls,
          message: `${surface} has had no event for over 24h (had ${calls} call${calls === 1 ? "" : "s"} in the prior 7 days)`,
        };
        attention.push(entry);
        knownFire += 1;
        if (index < 3) reasons.push(entry.message);
      }
      if (quiet.length > 3) reasons.push(`and ${quiet.length - 3} more quiet surface${quiet.length - 3 === 1 ? "" : "s"}`);
    }
  } else {
    add(
      {
        key: "source_stale:live_pages_read",
        class:
          input.livePages.reason === "not_configured" || input.livePages.reason === "no_service_key"
            ? "config_missing"
            : "source_stale",
        message: sourceFailure("live pages", input.livePages.reason),
      },
      false,
    );
  }

  if (input.loop.ok) {
    const jamHours = input.loop.value.hours.filter((hour) => {
      const at = timestampOf(hour.hour);
      return at !== null && at >= input.bounds.start && at < input.bounds.end && hour.jam > 0;
    }).length;
    if (jamHours > 0) {
      add({
        key: "incident:loop_jam",
        class: "incident",
        message: `${jamHours} loop hour${jamHours === 1 ? "" : "s"} jammed in the hours the loop API reports`,
      });
    }
  } else {
    add(
      {
        key: "config_missing:loop_api",
        class: input.loop.reason === "not_configured" || input.loop.reason === "no_service_key" ? "config_missing" : "incident",
        message: sourceFailure("loop", input.loop.reason),
      },
      false,
    );
  }

  if (knownFire > 0) return { status: "attention", reasons, attention };
  if (attention.length > 0) return { status: "unknown", reasons, attention };
  return { status: "ok", reasons: [], attention: [] };
}

export interface OverviewInput {
  window: OverviewWindow;
  now: number;
  events: ReadState<EventRow[]>;
  loop: ReadState<LoopTelemetry>;
  incidents: ReadState<number>;
  livePages: ReadState<LivePageRow[]>;
  vouchguard: ReadState<number>;
}

/** The pure assembly. Every reader is a named state so a test can prove a failure never becomes a zero. */
export function buildOverview(input: OverviewInput): OverviewPayload {
  const bounds = windowBounds(input.window, input.now);
  const paid = eventKpis(input.events, input.window, bounds);
  const loop = loopKpi(input.loop, input.window, bounds);
  const zeroStates: ZeroState[] = [];

  if (input.incidents.ok) {
    const count = input.incidents.value;
    zeroStates.push({
      key: "incidents",
      label: "Incidents",
      count,
      caption: count === 0 ? "0 — no open alerts" : `${count} open`,
    });
  }
  if (input.vouchguard.ok) {
    const count = input.vouchguard.value;
    zeroStates.push({
      key: "vouchguard_passes",
      label: "VouchGuard passes",
      count,
      caption: count === 0 ? "0 — awaiting first issue" : `${count} issued`,
    });
  }

  return {
    window: input.window,
    generated_at: new Date(input.now).toISOString(),
    fire: deriveFire({ now: input.now, bounds, incidents: input.incidents, livePages: input.livePages, loop: input.loop }),
    // Contract order: paid calls, USDC settled, loop closures, guard refusals.
    kpis: [paid[0], paid[1], loop, paid[2]],
    zero_states: zeroStates,
  };
}

/* ── the readers ─────────────────────────────────────────────────────────────────────────────────────── */

export function eventsQuery(from: string, to: string, offset: number): string {
  return (
    "select=ts,decision,amount_usdc::text,source" +
    `&decision=in.${EVENT_DECISIONS}` +
    `&ts=gte.${encodeURIComponent(from)}` +
    `&ts=lt.${encodeURIComponent(to)}` +
    "&order=ts.asc,id.asc" +
    `&limit=${EVENT_PAGE_SIZE}&offset=${offset}`
  );
}

async function readEvents(bounds: WindowBounds, now: number): Promise<ReadState<EventRow[]>> {
  const rows: EventRow[] = [];
  const from = new Date(bounds.previousStart).toISOString();
  const to = new Date(bounds.end).toISOString();

  for (let offset = 0; ; offset += EVENT_PAGE_SIZE) {
    const result = await selectRowsStrict<EventRow>("events", eventsQuery(from, to, offset));
    if (!result.ok) return { ok: false, reason: result.reason };
    rows.push(...result.rows);
    if (rows.length > MAX_EVENT_ROWS) return { ok: false, reason: "too_large" };
    if (result.rows.length < EVENT_PAGE_SIZE) break;
  }

  return { ok: true, value: rows, computedAt: new Date(now).toISOString() };
}

const LOOP_TIMEOUT_MS = 5_000;

async function readLoop(now: number): Promise<ReadState<LoopTelemetry>> {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { ok: false, reason: "not_configured" };

  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/telemetry`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "forbidden" };
    if (!response.ok) return { ok: false, reason: "unreachable" };
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") return { ok: false, reason: "unreachable" };

    const record = payload as Record<string, unknown>;
    const rawHours = Array.isArray(record.hours) ? record.hours : [];
    const hours: LoopHour[] = [];
    for (const entry of rawHours) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Record<string, unknown>;
      const hour = typeof row.hour === "string" ? row.hour : null;
      const closed = asCount(row.closed_total);
      const jam = asCount(row.jam);
      if (!hour || closed === null) continue;
      hours.push({ hour, closed_total: closed, jam: jam ?? 0 });
    }

    const generatedAt = typeof record.generated_at === "string" && Number.isFinite(Date.parse(record.generated_at))
      ? new Date(Date.parse(record.generated_at)).toISOString()
      : null;
    return { ok: true, value: { generated_at: generatedAt, hours }, computedAt: generatedAt ?? new Date(now).toISOString() };
  } catch {
    // A missing host, a refused token, a timeout, invalid JSON — one unreachable state, and the cards say so.
    return { ok: false, reason: "unreachable" };
  }
}

async function readIncidents(): Promise<ReadState<number>> {
  const result = await countRows("incidents", "status=in.(open,monitoring)");
  return result.ok ? { ok: true, value: result.count, computedAt: null } : { ok: false, reason: result.reason };
}

async function readVouchguard(): Promise<ReadState<number>> {
  const result = await countRows("vouchguard_passes", "");
  return result.ok ? { ok: true, value: result.count, computedAt: null } : { ok: false, reason: result.reason };
}

async function readLivePages(): Promise<ReadState<LivePageRow[]>> {
  const result = await selectRowsStrict<LivePageDbRow>(
    "live_pages",
    "select=surface,last_seen_at,calls_7d::text,computed_at&order=last_seen_at.asc&limit=500",
  );
  if (!result.ok) return { ok: false, reason: result.reason };
  // `computed_at` is inside the materialized view: the refresh job stamps it and the view carries it,
  // so the alert's as-of cannot drift from the rows it is judging (host queue, 2026-12-12). Every row
  // shares one value; take the newest valid one. No rows means no as-of — the stale gate says so.
  let computedAt: string | null = null;
  for (const row of result.rows) {
    const at = timestampOf(row.computed_at);
    if (at !== null && (computedAt === null || at > Date.parse(computedAt))) computedAt = new Date(at).toISOString();
  }
  return {
    ok: true,
    value: result.rows.map((row) => ({
      surface: typeof row.surface === "string" ? row.surface : "",
      last_seen_at: typeof row.last_seen_at === "string" ? row.last_seen_at : null,
      calls_7d: asCount(row.calls_7d),
    })),
    computedAt,
  };
}

/**
 * Read everything the page needs. The four independent sources run together; the event rows paginate
 * inside their own reader. No exception escapes: a failure is a named state, and the cards render `—`.
 */
export async function readOverview(window: OverviewWindow, now: number = Date.now()): Promise<OverviewPayload> {
  const bounds = windowBounds(window, now);
  const [events, loop, incidents, livePages, vouchguard] = await Promise.all([
    readEvents(bounds, now),
    readLoop(now),
    readIncidents(),
    readLivePages(),
    readVouchguard(),
  ]);
  return buildOverview({ window, now, events, loop, incidents, livePages, vouchguard });
}
