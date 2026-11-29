import { NextResponse } from "next/server";
import { selectRows, isSupabaseConfigured } from "@/lib/supabase";
import {
  emptyProvenanceCounts,
  normalizeSource,
  type ProvenanceLabel,
} from "@/lib/provenance";

/**
 * The series behind the lander's charts.
 *
 * Two sources, both of which we already read elsewhere:
 *  - requests per day, last 30, stacked by source (our own telemetry)
 *  - npm installs per week, last 12, summed across every published package
 *
 * Both are returned as data rather than rendered on the server, so the lander stays a static page —
 * the same reason SettledStrip moved client-side after an incremental-regeneration failure that only
 * appeared on Workers.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

const PACKAGES = [
  "@paystage/mcp",
  "@paystage/preflight",
  "@paystage/policy",
  "@paystage/velocity",
  "@paystage/auth-watch",
  "@paystage/trade-preflight",
  "@paystage/x402-guard",
  "@paystage/x-evm",
  "@paystage/skill",
  "@paystage/ai-sdk",
];


const DAY_MS = 86_400_000;

function dayKey(iso: string): string {
  return iso.slice(0, 10);
}

async function npmWeekly(): Promise<Array<{ week: string; installs: number }> | null> {
  const end = new Date();
  const start = new Date(end.getTime() - 12 * 7 * DAY_MS);
  const range = `${start.toISOString().slice(0, 10)}:${end.toISOString().slice(0, 10)}`;

  try {
    const perPackage = await Promise.all(
      PACKAGES.map(async (name) => {
        const res = await fetch(`https://api.npmjs.org/downloads/range/${range}/${encodeURIComponent(name)}`, {
          next: { revalidate: 3600 },
        });
        if (!res.ok) return [];
        const body = (await res.json()) as { downloads?: Array<{ day: string; downloads: number }> };
        return body.downloads ?? [];
      }),
    );

    const byDay = new Map<string, number>();
    for (const days of perPackage) {
      for (const d of days) byDay.set(d.day, (byDay.get(d.day) ?? 0) + d.downloads);
    }

    // Bucket into weeks ending today, so the last bar is the week in progress and is labelled as such.
    const buckets: Array<{ week: string; installs: number }> = [];
    for (let w = 11; w >= 0; w--) {
      const endOfWeek = new Date(end.getTime() - w * 7 * DAY_MS);
      const startOfWeek = new Date(endOfWeek.getTime() - 7 * DAY_MS);
      let sum = 0;
      for (const [day, count] of byDay) {
        if (day > startOfWeek.toISOString().slice(0, 10) && day <= endOfWeek.toISOString().slice(0, 10)) {
          sum += count;
        }
      }
      buckets.push({ week: endOfWeek.toISOString().slice(0, 10), installs: sum });
    }
    return buckets;
  } catch {
    return null;
  }
}

type DailyRow = { day: string; source: string; n: number };

/**
 * Requests per day, from the database's own counts.
 *
 * Reading events and bucketing them here was wrong twice over: PostgREST caps a response at 1000 rows
 * (the project's db-max-rows), and without an order clause those rows were the oldest — so a month of
 * traffic charted as three days. `events_daily` counts in Postgres, so the 30 rows we need are exactly
 * 30 rows, and no cap can silently truncate a chart again.
 */
type DailyCounts = { day: string } & Record<ProvenanceLabel, number>;

async function requestsDaily(): Promise<DailyCounts[] | null> {
  if (!isSupabaseConfigured()) return null;
  const since = new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10);
  const rows = await selectRows<DailyRow>(
    "events_daily",
    `select=day,source,n&day=gte.${since}&order=day.desc`,
  );
  if (rows === null) return null;

  // `events_daily` groups by the stored value. Old rows still say `real`/`synthetic`/`test`, so the // provenance-wording: stored-value
  // read maps both vocabularies onto the four labels before adding the day up. Nothing is rewritten.
  const byDay = new Map<string, Record<ProvenanceLabel, number>>();
  for (const row of rows) {
    const bucket = byDay.get(row.day) ?? emptyProvenanceCounts();
    bucket[normalizeSource(row.source)] += row.n;
    byDay.set(row.day, bucket);
  }

  const days: DailyCounts[] = [];
  for (let i = 29; i >= 0; i--) {
    const day = new Date(Date.now() - i * DAY_MS).toISOString().slice(0, 10);
    days.push({ day, ...(byDay.get(day) ?? emptyProvenanceCounts()) });
  }
  return days;
}

/**
 * Measured latency, not a claimed one.
 *
 * The page said "~40 ms" while the real p50 was 185 ms. A number nobody re-measures is eventually false,
 * so the page reads this instead of asserting it — and says how many calls it is based on.
 */
async function latency(): Promise<{ n: number; p50: number; p90: number } | null> {
  if (!isSupabaseConfigured()) return null;
  const rows = await selectRows<{ n: number; p50: number; p90: number }>(
    "events_latency_7d",
    "select=n,p50,p90&limit=1",
  );
  return rows && rows.length > 0 ? rows[0] : null;
}

export async function GET() {
  const [weekly, daily, lat] = await Promise.all([npmWeekly(), requestsDaily(), latency()]);
  return NextResponse.json(
    {
      npm: weekly,
      requests: daily,
      latency: lat,
      note: "npm installs include our own CI and mirrors; request bars are split by the four events.source labels, including our own load and probes.",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
