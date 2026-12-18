import "server-only";

import type {
  Incident,
  MetricsSummary,
  StatusFlag,
  TelemetryEvent,
  VolumePoint,
} from "@/lib/types";
import {
  emptyProvenanceCounts,
  isOwnProvenance,
  normalizeSource,
  PROVENANCE_LABELS,
} from "@/lib/provenance";
import { isSupabaseConfigured, selectRows } from "@/lib/supabase";

type EventRow = {
  id: string;
  ts: string;
  source: string | null;
  tool: string | null;
  decision: string | null;
  reason_codes: string[] | null;
  network: string | null;
  latency_ms: number | null;
  /* `amount_usdc` is not mapped here; the metrics payload carries no money figure. When one is added it
     must be selected `::text` and decoded by `lib/numeric.ts`, never coerced. */
  tx_hash: string | null;
  /** Added 2026-11-12: the address that settled, from the PAYMENT-RESPONSE receipt. */
  payer: string | null;
  external?: boolean | null;
  request_id: string | null;
  facilitator_status: string | null;
  error_class: string | null;
};

/**
 * Wallets we operate. Kept beside the payload mapper so "is this ours" cannot drift from what is published.
 */
const OURS_HINT = /^0xc64a71e1|^0x73fb4a47/i;
function isOurs(payer: string | null | undefined): boolean {
  return typeof payer === "string" && OURS_HINT.test(payer);
}

type IncidentRow = {
  id: string;
  opened_at: string;
  closed_at: string | null;
  severity: string | null;
  title: string | null;
  summary: string | null;
  status: string | null;
  public: boolean | null;
};

const DEFAULT_STATUS_URL = "https://sepolia.api.paystage.xyz/v1/public/status";
const EVENT_LIMIT = 500;
const INCIDENT_LIMIT = 20;
const LATENCY_THRESHOLD_MS = 5000;
const HOUR_MS = 60 * 60 * 1000;
const WINDOW_HOURS = 24;

function mapEvent(row: EventRow): TelemetryEvent {
  return {
    id: row.id,
    source: normalizeSource(row.source),
    kind: row.tool ?? "unknown",
    status: row.decision ?? "unknown",
    route: row.network ?? "unknown",
    message: row.error_class ?? row.facilitator_status ?? null,
    created_at: row.ts,
    latency_ms: typeof row.latency_ms === "number" ? row.latency_ms : null,
    tx_hash: row.tx_hash ?? null,
    /**
     * The payer address is not served unless it is ours.
     *
     * `/api/metrics` is a public payload, and `payer` on a settled row is the address that signed. The console needs to know whether a settlement was *external* or our own traffic, and a
     * boolean answers that without publishing a stranger's pseudonym — an address carries a history, and republishing it invites somebody else to deanonymise them with our help
     * (docs/first-payer.md). Today the only value in this field is our loadgen wallet, so this changes nothing visible; it stops the day one external payer would have made it a leak.
     */
    payer: isOurs(row.payer) ? row.payer : null,
    external: row.payer ? !isOurs(row.payer) : null,
  };
}

function mapIncident(row: IncidentRow): Incident {
  const rawSeverity = (row.severity ?? "").trim().toLowerCase();
  const severity: Incident["severity"] =
    rawSeverity === "warning" ? "major" : (rawSeverity as Incident["severity"]) || "major";

  const rawStatus = (row.status ?? "").trim().toLowerCase();
  const status: Incident["status"] =
    rawStatus === "open" || rawStatus === "resolved" || rawStatus === "monitoring"
      ? rawStatus
      : "open";

  return {
    id: row.id,
    created_at: row.opened_at,
    title: row.title ?? "",
    severity,
    status,
    summary: row.summary ?? null,
  };
}

/**
 * Build 24 hourly volume buckets ending at `now`.
 *
 * All four labels are counted, including our own traffic. Hiding our load from a volume chart is the
 * same mistake as counting it as demand: the chart can only be read if every cause is visible and
 * named. The legend and the totals under the heading spell the labels out.
 */
function buildVolume(events: TelemetryEvent[], now: Date): VolumePoint[] {
  const endMs = now.getTime();
  const startMs = endMs - WINDOW_HOURS * HOUR_MS;

  const buckets: VolumePoint[] = [];
  for (let i = 0; i < WINDOW_HOURS; i += 1) {
    const bucketStart = startMs + i * HOUR_MS;
    buckets.push({
      bucket: new Date(bucketStart).toISOString(),
      ...emptyProvenanceCounts(),
    });
  }

  for (const event of events) {
    const ts = Date.parse(event.created_at);
    if (Number.isNaN(ts)) continue;
    if (ts < startMs || ts >= endMs) continue;

    const index = Math.floor((ts - startMs) / HOUR_MS);
    const bucket = buckets[index];
    if (!bucket) continue;

    bucket[event.source] += 1;
  }

  return buckets;
}

function deriveFlags(events: TelemetryEvent[]): StatusFlag[] {
  const flags: StatusFlag[] = [];
  // Live issue flags are about traffic we did not cause. Our own labels stay out; `unknown-agent`
  // stays in, because a caller we cannot name is still a caller who met a broken endpoint.
  const notOurs = events.filter((e) => !isOwnProvenance(e.source));

  const facilitatorErrors = notOurs.filter((e) =>
    (e.message ?? "").toLowerCase().includes("facilitator"),
  );
  if (facilitatorErrors.length > 0) {
    flags.push({
      id: "facilitator_error",
      label: "Facilitator errors",
      severity: facilitatorErrors.length > 5 ? "major" : "minor",
      active: true,
      detail: `${facilitatorErrors.length} facilitator error event(s)`,
    });
  }

  const settlementErrors = notOurs.filter((e) => {
    const msg = (e.message ?? "").toLowerCase();
    const status = (e.status ?? "").toLowerCase();
    return msg.includes("settlement") || status.includes("settle");
  });
  if (settlementErrors.length > 0) {
    flags.push({
      id: "settlement",
      label: "Settlement issues",
      severity: settlementErrors.length > 5 ? "major" : "minor",
      active: true,
      detail: `${settlementErrors.length} settlement-related event(s)`,
    });
  }

  const slow = notOurs.filter(
    (e) => typeof e.latency_ms === "number" && e.latency_ms > 5000,
  );
  if (slow.length > 0) {
    flags.push({
      id: "latency",
      label: "High latency",
      severity: slow.length > 10 ? "major" : "minor",
      active: true,
      detail: `${slow.length} event(s) exceeded 5000ms`,
    });
  }

  return flags;
}

function emptySummary(note?: string): MetricsSummary {
  return {
    configured: false,
    provenanceCounts24h: emptyProvenanceCounts(),
    uniquePayers24h: 0,
    issuesOpen: 0,
    uptimePct: 100,
    flags: [],
    volume: [],
    events: [],
    incidents: [],
    generatedAt: new Date().toISOString(),
    ...(note ? { note } : {}),
  };
}

async function fetchPublicStatusFlags(): Promise<StatusFlag[]> {
  const url = process.env.NEXT_PUBLIC_STATUS_URL || DEFAULT_STATUS_URL;
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    if (!res.ok) return [];
    const data: unknown = await res.json();
    if (!data || typeof data !== "object") return [];

    const record = data as Record<string, unknown>;
    const rawFlags = Array.isArray(record.flags) ? record.flags : [];
    const flags: StatusFlag[] = [];
    for (const raw of rawFlags) {
      if (!raw || typeof raw !== "object") continue;
      const f = raw as Record<string, unknown>;
      const id =
        typeof f.id === "string"
          ? f.id
          : typeof f.flag === "string"
            ? f.flag
            : null;
      if (!id) continue;
      const triggered = f.triggered === true || f.active === true;
      const count = typeof f.count === "number" ? f.count : undefined;
      flags.push({
        id,
        label: typeof f.label === "string" ? f.label : id,
        severity:
          f.severity === "critical"
            ? "critical"
            : f.severity === "major" || f.severity === "warning"
              ? "major"
              : f.severity === "info"
                ? "info"
                : "minor",
        active: triggered,
        detail: count != null ? `${count} event(s)` : null,
      });
    }
    return flags;
  } catch {
    return [];
  }
}

export async function getMetrics(): Promise<MetricsSummary> {
  const now = new Date();

  if (!isSupabaseConfigured()) {
    const flags = await fetchPublicStatusFlags();
    return {
      ...emptySummary("Telemetry not configured"),
      flags,
      issuesOpen: flags.length,
    };
  }

  try {
    const since = new Date(now.getTime() - WINDOW_HOURS * HOUR_MS).toISOString();

    const [eventRows, incidentRows] = await Promise.all([
      selectRows<EventRow>(
        "events",
        `select=*&ts=gte.${encodeURIComponent(since)}&order=ts.desc&limit=${EVENT_LIMIT}`,
      ),
      selectRows<IncidentRow>(
        "incidents",
        `select=*&public=eq.true&status=in.(open,monitoring)&order=opened_at.desc&limit=${INCIDENT_LIMIT}`,
      ),
    ]);

    const events = (eventRows ?? []).map(mapEvent);
    const incidents = (incidentRows ?? []).map(mapIncident);

    // Distinct addresses that actually settled, over traffic we did not label as our own. A payer is
    // counted once no matter how many calls they made, and only when a settlement receipt gave us an
    // address — an unparseable receipt contributes nothing rather than a placeholder.
    const payers = new Set<string>();
    for (const event of events) {
      if (isOwnProvenance(event.source)) continue;
      if (!event.tx_hash) continue;
      if (typeof event.payer === "string" && /^0x[0-9a-f]{40}$/i.test(event.payer)) {
        payers.add(event.payer.toLowerCase());
      }
    }
    const uniquePayers24h = payers.size;

    // The one count every headline prints is this record: all four labels, never a subset.
    const provenanceCounts24h = emptyProvenanceCounts();
    for (const event of events) provenanceCounts24h[event.source] += 1;

    // The funnel, in the order a stranger experiences it:
    //   saw a 402 challenge  →  asked for a verdict  →  settled
    // Counted from the same 24h window as everything else, and each stage is a subset of the one
    // before it in intent, not in data — an agent can settle without ever calling the evaluator, so
    // these are three observations rather than a strict chain. The renderer says so.
    let challenges = 0;
    let evaluations = 0;
    let settles = 0;
    for (const event of events) {
      if (event.status === "402") challenges += 1;
      else if (event.status === "pay" || event.status === "review" || event.status === "do_not_pay") {
        evaluations += 1;
      } else if (event.status === "settled") settles += 1;
    }

    const flags = deriveFlags(events);
    const issuesOpen = flags.length + incidents.filter((i) => i.status === "open").length;

    const volume = buildVolume(events, now);

    const totalNotOurs = PROVENANCE_LABELS.filter((label) => !isOwnProvenance(label)).reduce(
      (sum, label) => sum + volume.reduce((bucketSum, bucket) => bucketSum + bucket[label], 0),
      0,
    );
    const uptimePct =
      totalNotOurs === 0 ? 100 : Math.max(0, Math.min(100, 100 - (flags.length / totalNotOurs) * 100));

    return {
      configured: true,
      provenanceCounts24h,
      uniquePayers24h,
      issuesOpen,
      uptimePct: Math.round(uptimePct * 100) / 100,
      flags,
      funnel: { challenges, evaluations, settles },
      volume,
      events,
      incidents,
      generatedAt: now.toISOString(),
    };
  } catch {
    return emptySummary("Telemetry unavailable");
  }
}
