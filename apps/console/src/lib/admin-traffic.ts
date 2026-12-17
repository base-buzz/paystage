import "server-only";

import { groupByChannel } from "@/lib/channel-counts";
import { windowBounds, type OverviewWindow, type ReadFailureReason } from "@/lib/admin-overview";
import {
  emptyProvenanceCounts,
  normalizeSource,
  type ProvenanceLabel,
} from "@/lib/provenance";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * The Traffic surface: who is arriving, through which channel, and whether a npm install is real.
 *
 * Every number is read from one of two places: the telemetry `events` table for calls, or the npm
 * downloads API for installs. A missing source is a named failure, never a zero; a successful read
 * with no rows is a `0`; and a question that has no qualifying row anywhere is `never`. Those two
 * words are kept apart in the data (see `CountState`) and in the rendered copy.
 *
 * `external` follows the founder-dashboard contract (`docs/plan/founder-dashboard.md`): an external
 * call is an `unknown-agent` row carrying a `client_package`. `operator-agent` is labelled traffic
 * from our own operator, not external demand, so it never enters the external count.
 */

export type TrafficReadState = "ok" | ReadFailureReason;

export interface TrafficEventRow {
  ts: string;
  source: string | null;
  client_package: string | null;
  payer: string | null;
  channel: string | null;
}

export interface TrafficRead {
  state: TrafficReadState;
  n: number | null;
  asOf: string | null;
  truncated: boolean;
}

export interface TrafficEver {
  /** Any event at all has been recorded, ever. */
  events: boolean | null;
  /** Any external call (unknown-agent + client_package) has been recorded, ever. */
  externalCalls: boolean | null;
  /** Any external payer address has been recorded, ever. */
  externalPayers: boolean | null;
}

export interface ChannelLine {
  channel: string | null;
  count: number;
  latest: string | null;
}

export interface TrafficChannels {
  known: ChannelLine[];
  unknown: ChannelLine;
  total: number;
  provenance: Record<ProvenanceLabel, number>;
}

export interface TrafficData {
  window: OverviewWindow;
  readAt: string;
  read: TrafficRead;
  total: number | null;
  provenance: Record<ProvenanceLabel, number>;
  externalCalls: number | null;
  externalPayers: number | null;
  ever: TrafficEver;
  channels: TrafficChannels | null;
  downloads: DownloadsSummary;
}

/**
 * The CI download floor, measured 2026-12-12/13 and recorded in `docs/research/traffic-strategy.md`:
 * "downloads are 76% our own CI (a ~1,190/week floor shared by 11 of 13 packages)". The same number
 * is in `docs/plan/founder-dashboard.md` on the same date. It is our own measurement, not a third
 * party's claim, and it is subtracted from every package's raw weekly downloads.
 */
export const NPM_CI_FLOOR_PER_WEEK = 1190;
export const NPM_CI_FLOOR_SOURCE =
  "measured 2026-12-13: ~1,190/week shared by 11 of 13 packages (docs/research/traffic-strategy.md; docs/plan/founder-dashboard.md)";

/** The packages released by `.github/workflows/release.yml` `PKGS` — the population a download can belong to. */
export const NPM_PACKAGES = [
  "@paystage/policy",
  "@paystage/receipt-verify",
  "@paystage/preflight",
  "@paystage/x402-guard",
  "@paystage/x402-guarded-client",
  "@paystage/x-evm",
  "@paystage/auth-watch",
  "@paystage/velocity",
  "@paystage/trade-preflight",
  "@paystage/skill",
  "@paystage/mcp",
  "@paystage/ai-sdk",
  "@paystage/channel",
  "@paystage/n8n",
  "@paystage/eliza-plugin",
  "@paystage/mandate",
  "@paystage/pass",
  "@paystage/payment-policy",
  "@paystage/session-key",
  "@paystage/agentkit-provider",
] as const;

export type PackageDownloadState = "ok" | "never" | "unreachable";

/**
 * A version string's release channel, read from its semver prerelease identifier:
 * `1.2.3` is stable, `1.2.3-canary.42` is canary, `0.0.0-stage` is stage. Any other
 * prerelease (`-rc.1`, `-beta.2`) stays its own `other` bucket rather than being mislabelled
 * stable or counted into one of the three named channels.
 */
export type VersionClass = "stable" | "canary" | "stage" | "other";
export const VERSION_CLASSES = ["stable", "canary", "stage", "other"] as const;

export interface VersionClassCounts {
  stable: number;
  canary: number;
  stage: number;
  other: number;
}

export interface DailyDownloadPoint {
  day: string;
  downloads: number;
}

export function emptyVersionCounts(): VersionClassCounts {
  return { stable: 0, canary: 0, stage: 0, other: 0 };
}

export function classifyVersion(version: string): VersionClass {
  const dash = version.indexOf("-");
  if (dash === -1) return "stable";
  const prerelease = version.slice(dash + 1).toLowerCase();
  const identifier = prerelease.split(".")[0];
  if (identifier === "canary") return "canary";
  if (identifier === "stage") return "stage";
  return "other";
}

/** Sum a `/versions/<pkg>/last-week` downloads map into the four version classes. */
export function summariseVersions(downloads: Record<string, number>): VersionClassCounts {
  const counts = emptyVersionCounts();
  for (const [version, count] of Object.entries(downloads)) {
    if (!Number.isFinite(count) || count < 0) continue;
    counts[classifyVersion(version)] += Math.trunc(count);
  }
  return counts;
}

function addVersionCounts(a: VersionClassCounts, b: VersionClassCounts): VersionClassCounts {
  return {
    stable: a.stable + b.stable,
    canary: a.canary + b.canary,
    stage: a.stage + b.stage,
    other: a.other + b.other,
  };
}

function normaliseDaily(points: DailyDownloadPoint[] | null | undefined): DailyDownloadPoint[] | null {
  if (!Array.isArray(points)) return null;
  const byDay = new Map<string, number>();
  for (const point of points) {
    if (typeof point.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(point.day)) return null;
    if (!Number.isFinite(point.downloads) || point.downloads < 0) return null;
    byDay.set(point.day, (byDay.get(point.day) ?? 0) + Math.trunc(point.downloads));
  }
  return [...byDay.entries()].map(([day, downloads]) => ({ day, downloads })).sort((a, b) => a.day.localeCompare(b.day));
}

function mergeDaily(series: DailyDownloadPoint[][]): DailyDownloadPoint[] {
  const byDay = new Map<string, number>();
  for (const points of series) {
    for (const point of points) byDay.set(point.day, (byDay.get(point.day) ?? 0) + point.downloads);
  }
  return [...byDay.entries()].map(([day, downloads]) => ({ day, downloads })).sort((a, b) => a.day.localeCompare(b.day));
}

export interface PackageDownload {
  name: string;
  state: PackageDownloadState;
  rawWeek: number | null;
  aboveFloor: number | null;
  /** Raw last-week downloads by version class; null when not read. Includes our CI. */
  versions: VersionClassCounts | null;
  /** Raw last-week downloads by UTC day; null when not read. Includes our CI. */
  daily: DailyDownloadPoint[] | null;
}

export interface DownloadsSummary {
  readAt: string;
  floorPerWeek: number;
  packages: PackageDownload[];
  /** Packages whose weekly downloads were read. */
  measured: number;
  /** Packages the registry has never heard of (404): `never`, not `0`. */
  never: number;
  /** Packages whose read failed: `unknown`, not `0`. */
  unreachable: number;
  totalRaw: number | null;
  totalAboveFloor: number | null;
  /** Raw last-week downloads by version class across measured packages; null when incomplete. */
  versionTotals: VersionClassCounts | null;
  /** Raw last-week downloads by UTC day across measured packages. */
  dailyTotals: DailyDownloadPoint[];
  /** Packages whose version-class split was read. */
  versionsMeasured: number;
  /** Packages whose daily series was read. */
  dailyMeasured: number;
}

export function subtractCiFloor(raw: number, floor: number = NPM_CI_FLOOR_PER_WEEK): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, raw - floor);
}

export interface DownloadReadRow {
  name: string;
  state: PackageDownloadState;
  rawWeek: number | null;
  versions?: VersionClassCounts | null;
  daily?: DailyDownloadPoint[] | null;
}

export function summariseDownloads(
  results: DownloadReadRow[],
  readAt: string,
  floor: number = NPM_CI_FLOOR_PER_WEEK,
): DownloadsSummary {
  const packages: PackageDownload[] = results.map((row) => {
    if (row.state !== "ok" || row.rawWeek === null || !Number.isFinite(row.rawWeek)) {
      return {
        name: row.name,
        state: row.state === "never" ? "never" : "unreachable",
        rawWeek: row.state === "ok" && row.rawWeek !== null ? row.rawWeek : null,
        aboveFloor: null,
        versions: null,
        daily: null,
      };
    }
    const raw = Math.max(0, Math.trunc(row.rawWeek));
    return {
      name: row.name,
      state: "ok",
      rawWeek: raw,
      aboveFloor: subtractCiFloor(raw, floor),
      versions: row.versions ? { ...row.versions } : null,
      daily: normaliseDaily(row.daily),
    };
  });

  const measured = packages.filter((pkg) => pkg.state === "ok");
  const totalRaw = measured.length > 0 ? measured.reduce((sum, pkg) => sum + (pkg.rawWeek ?? 0), 0) : null;
  const totalAboveFloor =
    measured.length > 0 ? measured.reduce((sum, pkg) => sum + (pkg.aboveFloor ?? 0), 0) : null;
  const versionPackages = measured.filter((pkg) => pkg.versions !== null);
  const dailyPackages = measured.filter((pkg) => pkg.daily !== null);
  const versionTotals =
    measured.length > 0 && versionPackages.length === measured.length
      ? versionPackages.reduce((sum, pkg) => addVersionCounts(sum, pkg.versions ?? emptyVersionCounts()), emptyVersionCounts())
      : null;
  const dailyTotals =
    measured.length > 0 && dailyPackages.length === measured.length
      ? mergeDaily(dailyPackages.map((pkg) => pkg.daily ?? []))
      : [];

  return {
    readAt,
    floorPerWeek: floor,
    packages,
    measured: measured.length,
    never: packages.filter((pkg) => pkg.state === "never").length,
    unreachable: packages.filter((pkg) => pkg.state === "unreachable").length,
    totalRaw,
    totalAboveFloor,
    versionTotals,
    dailyTotals,
    versionsMeasured: versionPackages.length,
    dailyMeasured: dailyPackages.length,
  };
}

const DOWNLOAD_TIMEOUT_MS = 8_000;
/** Keep npm requests modest: two endpoints per package, four packages in flight at a time. */
const DOWNLOAD_PACKAGE_CONCURRENCY = 4;

function parseVersionsBody(body: unknown): VersionClassCounts | null {
  if (typeof body !== "object" || body === null) return null;
  const downloads = (body as { downloads?: unknown }).downloads;
  if (typeof downloads !== "object" || downloads === null || Array.isArray(downloads)) return null;
  const counts = emptyVersionCounts();
  for (const [version, value] of Object.entries(downloads as Record<string, unknown>)) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
    counts[classifyVersion(version)] += Math.trunc(value);
  }
  return counts;
}

function parseDailyBody(body: unknown): DailyDownloadPoint[] | null {
  if (typeof body !== "object" || body === null) return null;
  const downloads = (body as { downloads?: unknown }).downloads;
  if (!Array.isArray(downloads)) return null;
  const points: DailyDownloadPoint[] = [];
  for (const row of downloads) {
    if (typeof row !== "object" || row === null) return null;
    const { day, downloads: count } = row as { day?: unknown; downloads?: unknown };
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return null;
    points.push({ day, downloads: Math.trunc(count) });
  }
  return points.sort((a, b) => a.day.localeCompare(b.day));
}

async function readPackageDownload(name: string, fetchImpl: typeof fetch): Promise<DownloadReadRow> {
  const encoded = encodeURIComponent(name);
  const versionsUrl = `https://api.npmjs.org/versions/${encoded}/last-week`;
  const rangeUrl = `https://api.npmjs.org/downloads/range/last-week/${encoded}`;
  try {
    const [versionsRes, rangeRes] = await Promise.all([
      fetchImpl(versionsUrl, {
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      }),
      fetchImpl(rangeUrl, {
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      }),
    ]);
    if (versionsRes.status === 404 && rangeRes.status === 404) {
      return { name, state: "never", rawWeek: null, versions: null, daily: null };
    }
    if (!versionsRes.ok || !rangeRes.ok) {
      return { name, state: "unreachable", rawWeek: null, versions: null, daily: null };
    }
    let versionsBody: unknown;
    let rangeBody: unknown;
    try {
      [versionsBody, rangeBody] = await Promise.all([versionsRes.json(), rangeRes.json()]);
    } catch {
      return { name, state: "unreachable", rawWeek: null, versions: null, daily: null };
    }
    const versions = parseVersionsBody(versionsBody);
    const daily = parseDailyBody(rangeBody);
    if (!versions || !daily) {
      return { name, state: "unreachable", rawWeek: null, versions: null, daily: null };
    }
    const rawWeek = VERSION_CLASSES.reduce((sum, key) => sum + versions[key], 0);
    return { name, state: "ok", rawWeek, versions, daily };
  } catch {
    return { name, state: "unreachable", rawWeek: null, versions: null, daily: null };
  }
}

async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await run(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Read last-week downloads for every released package: `/versions/<pkg>/last-week` gives the
 * version-class split and `/downloads/range/last-week/<pkg>` gives the daily series. Both are
 * the same 7-day window; a package with either read failing is `unreachable`, never zero.
 */
export async function readDownloads(
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
  packages: readonly string[] = NPM_PACKAGES,
  concurrency: number = DOWNLOAD_PACKAGE_CONCURRENCY,
): Promise<DownloadsSummary> {
  const results = await mapWithConcurrency(packages, concurrency, (name) => readPackageDownload(name, fetchImpl));
  return summariseDownloads(results, new Date(now).toISOString());
}

export function isExternalCall(row: TrafficEventRow): boolean {
  const packageName = (row.client_package ?? "").trim();
  return normalizeSource(row.source) === "unknown-agent" && packageName !== "";
}

export function isExternalProvenance(row: TrafficEventRow): boolean {
  return normalizeSource(row.source) === "unknown-agent";
}

export function countExternalCalls(rows: TrafficEventRow[]): number {
  return rows.filter(isExternalCall).length;
}

export function countExternalPayers(rows: TrafficEventRow[]): number {
  const payers = new Set<string>();
  for (const row of rows) {
    if (!isExternalProvenance(row)) continue;
    const payer = (row.payer ?? "").trim().toLowerCase();
    if (payer) payers.add(payer);
  }
  return payers.size;
}

export function summariseChannels(rows: TrafficEventRow[]): TrafficChannels {
  const counts = groupByChannel(rows);
  const latest = new Map<string | null, string>();
  for (const row of rows) {
    const key = typeof row.channel === "string" && row.channel.length > 0 ? row.channel : null;
    const at = Date.parse(row.ts);
    if (!Number.isFinite(at)) continue;
    const previous = latest.get(key);
    if (!previous || at > (Date.parse(previous) || Number.NEGATIVE_INFINITY)) {
      latest.set(key, new Date(at).toISOString());
    }
  }
  return {
    known: counts.channels.map((row) => ({
      channel: row.channel,
      count: row.count,
      latest: latest.get(row.channel) ?? null,
    })),
    unknown: { channel: null, count: counts.unknown, latest: latest.get(null) ?? null },
    total: counts.total,
    provenance: counts.provenance,
  };
}

export function trafficEventsQuery(from: string, to: string, offset: number): string {
  return (
    "select=ts,source,client_package,payer,channel" +
    `&ts=gte.${encodeURIComponent(from)}` +
    `&ts=lt.${encodeURIComponent(to)}` +
    "&order=ts.asc,id.asc" +
    `&limit=${TRAFFIC_PAGE_SIZE}&offset=${offset}`
  );
}

/**
 * The event read is bounded. 30 days of the narrow columns above measured well below this cap; hitting
 * it is a named `too_large` failure rather than a silently truncated total.
 */
const TRAFFIC_PAGE_SIZE = 1_000;
const MAX_TRAFFIC_ROWS = 30_000;

export interface TrafficEventRead {
  state: TrafficReadState;
  rows: TrafficEventRow[];
  n: number | null;
  asOf: string | null;
  truncated: boolean;
}

function newest(rows: TrafficEventRow[]): string | null {
  let best = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const at = Date.parse(row.ts);
    if (Number.isFinite(at) && at > best) best = at;
  }
  return Number.isFinite(best) ? new Date(best).toISOString() : null;
}

async function readTrafficEvents(bounds: { start: number; end: number }, now: number): Promise<TrafficEventRead> {
  const from = new Date(bounds.start).toISOString();
  const to = new Date(bounds.end).toISOString();
  const rows: TrafficEventRow[] = [];
  for (let offset = 0; ; offset += TRAFFIC_PAGE_SIZE) {
    const result = await selectRowsStrict<TrafficEventRow>("events", trafficEventsQuery(from, to, offset));
    if (!result.ok) {
      return { state: result.reason, rows: [], n: null, asOf: null, truncated: false };
    }
    rows.push(...result.rows);
    if (rows.length >= MAX_TRAFFIC_ROWS) {
      return {
        state: "too_large",
        rows: [],
        n: null,
        asOf: null,
        truncated: true,
      };
    }
    if (result.rows.length < TRAFFIC_PAGE_SIZE) break;
  }
  return {
    state: "ok",
    rows,
    n: rows.length,
    asOf: newest(rows) ?? new Date(now).toISOString(),
    truncated: false,
  };
}

const UNKNOWN_PROVENANCE_FILTER =
  "or=(source.in.(unknown-agent,real,free-tier),source.is.null)";

async function probeExists(filter: string): Promise<boolean | null> {
  const query = `select=id${filter ? `&${filter}` : ""}&limit=1`;
  const result = await selectRowsStrict<{ id?: string }>("events", query);
  if (!result.ok) return null;
  return result.rows.length > 0;
}

export function summariseTraffic(
  rows: TrafficEventRow[],
  window: OverviewWindow,
  now: number,
  read: TrafficRead,
  ever: TrafficEver,
  downloads: DownloadsSummary,
): TrafficData {
  if (read.state !== "ok") {
    return {
      window,
      readAt: new Date(now).toISOString(),
      read,
      total: null,
      provenance: emptyProvenanceCounts(),
      externalCalls: null,
      externalPayers: null,
      ever: { events: null, externalCalls: null, externalPayers: null },
      channels: null,
      downloads,
    };
  }

  const provenance = emptyProvenanceCounts();
  for (const row of rows) provenance[normalizeSource(row.source)] += 1;

  return {
    window,
    readAt: new Date(now).toISOString(),
    read,
    total: rows.length,
    provenance,
    externalCalls: countExternalCalls(rows),
    externalPayers: countExternalPayers(rows),
    ever,
    channels: summariseChannels(rows),
    downloads,
  };
}

export async function readTraffic(
  window: OverviewWindow,
  now: number = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<TrafficData> {
  const bounds = windowBounds(window, now);
  const [eventsRead, downloads] = await Promise.all([
    readTrafficEvents(bounds, now),
    readDownloads(fetchImpl, now),
  ]);

  let ever: TrafficEver = { events: null, externalCalls: null, externalPayers: null };
  if (eventsRead.state === "ok") {
    const [everEvents, everCalls, everPayers] = await Promise.all([
      probeExists(""),
      probeExists(`${UNKNOWN_PROVENANCE_FILTER}&client_package=not.is.null`),
      probeExists(`${UNKNOWN_PROVENANCE_FILTER}&payer=not.is.null`),
    ]);
    ever = { events: everEvents, externalCalls: everCalls, externalPayers: everPayers };
  }

  const read: TrafficRead = {
    state: eventsRead.state,
    n: eventsRead.n,
    asOf: eventsRead.asOf,
    truncated: eventsRead.truncated,
  };

  if (eventsRead.state !== "ok") {
    return summariseTraffic([], window, now, read, ever, downloads);
  }
  return summariseTraffic(eventsRead.rows, window, now, read, ever, downloads);
}
