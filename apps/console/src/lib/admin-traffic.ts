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

export interface PackageDownload {
  name: string;
  state: PackageDownloadState;
  rawWeek: number | null;
  aboveFloor: number | null;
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
}

export function subtractCiFloor(raw: number, floor: number = NPM_CI_FLOOR_PER_WEEK): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, raw - floor);
}

export function summariseDownloads(
  results: Array<{ name: string; state: PackageDownloadState; rawWeek: number | null }>,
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
      };
    }
    const raw = Math.max(0, Math.trunc(row.rawWeek));
    return { name: row.name, state: "ok", rawWeek: raw, aboveFloor: subtractCiFloor(raw, floor) };
  });

  const measured = packages.filter((pkg) => pkg.state === "ok");
  const totalRaw = measured.length > 0 ? measured.reduce((sum, pkg) => sum + (pkg.rawWeek ?? 0), 0) : null;
  const totalAboveFloor =
    measured.length > 0 ? measured.reduce((sum, pkg) => sum + (pkg.aboveFloor ?? 0), 0) : null;

  return {
    readAt,
    floorPerWeek: floor,
    packages,
    measured: measured.length,
    never: packages.filter((pkg) => pkg.state === "never").length,
    unreachable: packages.filter((pkg) => pkg.state === "unreachable").length,
    totalRaw,
    totalAboveFloor,
  };
}

const DOWNLOAD_TIMEOUT_MS = 8_000;

/** Read last-week downloads for every released package, one request per package in parallel. */
export async function readDownloads(
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
  packages: readonly string[] = NPM_PACKAGES,
): Promise<DownloadsSummary> {
  const results = await Promise.all(
    packages.map(async (name): Promise<{ name: string; state: PackageDownloadState; rawWeek: number | null }> => {
      const url = `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(name)}`;
      try {
        const response = await fetchImpl(url, {
          cache: "no-store",
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        });
        if (response.status === 404) return { name, state: "never", rawWeek: null };
        if (!response.ok) return { name, state: "unreachable", rawWeek: null };
        const body = (await response.json()) as { downloads?: unknown };
        if (typeof body.downloads !== "number" || !Number.isFinite(body.downloads) || body.downloads < 0) {
          return { name, state: "unreachable", rawWeek: null };
        }
        return { name, state: "ok", rawWeek: body.downloads };
      } catch {
        return { name, state: "unreachable", rawWeek: null };
      }
    }),
  );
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
