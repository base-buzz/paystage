import "server-only";

import { BUILD_INFO } from "@/lib/build-info.generated";
import { readLoopTelemetry, type LoopHourRow, type LoopTelemetryRead } from "@/lib/admin-loop";
import { readTelemetryManager, type TelemetryManagerRead } from "@/lib/admin-telemetry-manager";
import mergeHealthSnapshot from "@/lib/merge-health.generated.json";
import { assertMergeHealthRecord, type MergeHealthRecord } from "@/lib/merge-health";

/**
 * The Machine tab: the build machine, not the product.
 *
 * Four probes, and **none of them is a health score** — a made-up 98% would be the one number this tab
 * must never print. Each panel either carries the fact it read, with the reading's own timestamp, or
 * names the probe that is missing:
 *
 *  - **CI runs** — the GitHub API. A `GITHUB_TOKEN` is used when the Worker has one; without it the
 *    read is unauthenticated and shares the egress IP's 60-requests/hour budget, which the panel states.
 *    A failed read is `rate_limited` / `forbidden` / `unreachable`, never "0 runs".
 *  - **Deploy shas** — this console's own build stamp is compiled in (`BUILD_INFO`). The other hosts
 *    have **no deploy ledger reachable from the Worker**: `docs/state/deploys.jsonl` is a host file and
 *    there is no `deploys` table. That is a gap, and the panel says so instead of inventing a sha.
 *  - **Canary version** — npm's `dist-tags.canary` for the umbrella package, with the publish time.
 *    The release workflow publishes `x.y.z-canary.<run>` under the `canary` tag.
 *  - **Loop scheduler** — `last_tick` is `max(loop.events.at)` where `kind='tick'`, printed as NZ time.
 *    A missing tick is null and prints "not recorded", never a zero or the epoch; the newest hourly
 *    rollup and live-session count are printed beside it.
 */

const TIMEOUT_MS = 5_000;
const REPO = "base-buzz/paystage";
const CANARY_PACKAGE = "@paystage/mcp";
const CANARY_URL = `https://registry.npmjs.org/${encodeURIComponent(CANARY_PACKAGE).replace("%40", "@")}`;

export interface CiRun {
  name: string;
  conclusion: string | null;
  status: string;
  createdAt: string;
  sha: string | null;
  url: string | null;
}

export type CiRead =
  | { state: "ok"; token: boolean; runs: CiRun[]; n: number }
  | { state: "rate_limited" | "forbidden" | "unreachable"; token: boolean; note: string };

export interface CanaryRead {
  version: string | null;
  publishedAt: string | null;
  state: "ok" | "no_canary_tag" | "unreachable";
}

export interface SchedulerRead {
  state: "ok" | "not_configured" | "forbidden" | "unreachable";
  /** The scheduler's own heartbeat: max(loop.events.at) where kind='tick', null when not recorded. */
  lastTick: string | null;
  /** The newest hourly rollup the loop API reported — an aggregate, not a tick. */
  newestHour: string | null;
  generatedAt: string | null;
  sessionCount: number | null;
  /** The loop API's hourly rollup (newest first), so the charts draw the same rows the tab reads. */
  hours: LoopHourRow[];
  /** The TM snapshot's loop mirror, used when the Worker cannot reach the loop API. */
  mirror?: { at: string | null; rows: number | null; states: Record<string, number> | null } | null;
}

export interface OldestClaimRead {
  state: "ok" | "not_reported" | "not_configured" | "forbidden" | "unreachable";
  asOf: string | null;
  claimed: number | null;
  live: number | null;
  stale: number | null;
  cap: number | null;
  oldestMinutes: number | null;
}

export interface MachineData {
  readAt: string;
  ci: CiRead;
  deploy: {
    console: { sha: string; builtAt: string; source: string } | null;
    /** The sentence that names the missing deploy ledger. Null when a ledger was read (never, today). */
    absent: string | null;
  };
  canary: CanaryRead;
  scheduler: SchedulerRead;
  /** Dated lane-branch snapshot, measured against `origin/main` by `scripts/gen-admin-merge-health.mjs`. */
  mergeHealth: MergeHealthRecord;
  /** Live oldest claim from the loop API's `merge_health.claim_age` block (#1221). */
  oldestClaim: OldestClaimRead;
  /** Telemetry Manager snapshot (host vitals, seven-zone traffic, alerts, waiting-on-Dave, schedule health) (#1614). */
  telemetryManager: TelemetryManagerRead;
}

/** The committed snapshot is validated once at module load; a bad base ref fails before any figure prints. */
export const MACHINE_MERGE_HEALTH: MergeHealthRecord = assertMergeHealthRecord(mergeHealthSnapshot);

function ghHeaders(token: string | null): HeadersInit {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "PayStageAdmin/1.0",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function readCiRuns(): Promise<CiRead> {
  const token = process.env.GITHUB_TOKEN?.trim() || null;
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/actions/runs?per_page=10`, {
      headers: ghHeaders(token),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 403 || response.status === 429) {
      return {
        state: token ? "forbidden" : "rate_limited",
        token: Boolean(token),
        note: token
          ? "GitHub refused the token's read (403), so no run was read"
          : "no GITHUB_TOKEN is configured and the unauthenticated GitHub allowance is exhausted (60 requests/hour per IP)",
      };
    }
    if (!response.ok) {
      return { state: "unreachable", token: Boolean(token), note: `GitHub answered ${response.status}, so no run was read` };
    }
    const payload = (await response.json()) as { workflow_runs?: unknown };
    const raw = Array.isArray(payload.workflow_runs) ? payload.workflow_runs : [];
    const runs: CiRun[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Record<string, unknown>;
      const createdAt = typeof row.created_at === "string" && Number.isFinite(Date.parse(row.created_at)) ? new Date(Date.parse(row.created_at)).toISOString() : null;
      if (!createdAt) continue;
      runs.push({
        name: typeof row.name === "string" ? row.name : "unnamed workflow",
        conclusion: typeof row.conclusion === "string" ? row.conclusion : null,
        status: typeof row.status === "string" ? row.status : "unknown",
        createdAt,
        sha: typeof row.head_sha === "string" ? row.head_sha : null,
        url: typeof row.html_url === "string" ? row.html_url : null,
      });
    }
    return { state: "ok", token: Boolean(token), runs, n: runs.length };
  } catch {
    return {
      state: "unreachable",
      token: Boolean(token),
      note: "the GitHub API did not answer, so no run was read",
    };
  }
}

export async function readCanary(): Promise<CanaryRead> {
  try {
    const response = await fetch(CANARY_URL, {
      headers: { Accept: "application/json", "User-Agent": "PayStageAdmin/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return { version: null, publishedAt: null, state: "unreachable" };
    const payload = (await response.json()) as {
      "dist-tags"?: Record<string, string>;
      time?: Record<string, string>;
    };
    const version = payload["dist-tags"]?.canary ?? null;
    if (!version) return { version: null, publishedAt: null, state: "no_canary_tag" };
    const publishedAt = payload.time?.[version] && Number.isFinite(Date.parse(payload.time[version])) ? new Date(Date.parse(payload.time[version])).toISOString() : null;
    return { version, publishedAt, state: "ok" };
  } catch {
    return { version: null, publishedAt: null, state: "unreachable" };
  }
}

export function summariseScheduler(
  read: LoopTelemetryRead,
  mirror: { at: string | null; rows: number | null; states: Record<string, number> | null } | null = null,
): SchedulerRead {
  if (!read.ok) {
    // The loop API tunnel was retired (#1639); the TM snapshot's loop mirror is the reachable source.
    if (mirror && mirror.at) return { state: "ok", lastTick: null, newestHour: mirror.at, generatedAt: mirror.at, sessionCount: null, hours: [], mirror };
    return { state: read.reason, lastTick: null, newestHour: null, generatedAt: null, sessionCount: null, hours: [] };
  }
  const dated = read.hours
    .map((row) => ({ row, at: Date.parse(row.hour) }))
    .filter((entry) => Number.isFinite(entry.at))
    .sort((a, b) => b.at - a.at);
  return {
    state: "ok",
    lastTick: read.lastTick,
    newestHour: dated.length > 0 ? new Date(dated[0].at).toISOString() : null,
    generatedAt: read.generatedAt,
    sessionCount: read.sessions.length,
    hours: read.hours,
  };
}

export function summariseOldestClaim(read: LoopTelemetryRead): OldestClaimRead {
  if (!read.ok) {
    return {
      state: read.reason,
      asOf: null,
      claimed: null,
      live: null,
      stale: null,
      cap: null,
      oldestMinutes: null,
    };
  }
  const health = read.mergeHealth;
  if (!health || health.state !== "ok") {
    return {
      state: "not_reported",
      asOf: health?.asOf ?? read.generatedAt,
      claimed: null,
      live: null,
      stale: null,
      cap: null,
      oldestMinutes: null,
    };
  }
  return {
    state: "ok",
    asOf: health.asOf ?? read.generatedAt,
    claimed: health.claimed,
    live: health.live,
    stale: health.stale,
    cap: health.cap,
    oldestMinutes: health.oldestMinutes,
  };
}

export async function readMachine(now: number = Date.now()): Promise<MachineData> {
  const [ci, canary, loop, telemetryManager] = await Promise.all([
    readCiRuns(),
    readCanary(),
    readLoopTelemetry(),
    readTelemetryManager(),
  ]);
  return {
    readAt: new Date(now).toISOString(),
    ci,
    deploy: {
      console: { sha: BUILD_INFO.sha, builtAt: BUILD_INFO.built_at, source: BUILD_INFO.source },
      absent:
        "no deploy ledger is reachable from the Worker: `docs/state/deploys.jsonl` is a file on the host and there is no `deploys` table, so the other hosts have no sha here. This console's own build stamp is above.",
    },
    canary,
    scheduler: summariseScheduler(loop, telemetryManager.snapshot?.loop ?? null),
    mergeHealth: MACHINE_MERGE_HEALTH,
    oldestClaim: summariseOldestClaim(loop),
    telemetryManager,
  };
}
