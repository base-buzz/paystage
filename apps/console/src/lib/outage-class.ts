/**
 * #1627 — the `outage` class on /liveness: a host whose paid routes answer 5xx while its root and
 * discovery files still serve.
 *
 * The six themonexus.com hosts were 402 on 2026-12-14 and 502 from 2026-12-16 to 2026-12-18 while
 * their root answered 200/403 and `/llms.txt`, `/openapi.json` and `/.well-known/x402` all answered
 * 200. They are one origin (187.77.71.153) and one payee (CVWx…) and they are an **outage, not a
 * dead seller**.
 *
 * `terminal.themonexus.com` is the reason the live flag is read from the probe: the observatory's
 * `lastCheck` is 2026-12-07 and still says HTTP 402, while the 2026-12-18 paid-route probe answered
 * 502. A frozen record date is not a liveness verdict, so the flag is the latest probe's and the
 * sentence says so.
 *
 * Everything here comes from `data/host-liveness/outage-themonexus-2026-12-18.json` through the pure
 * classifier in `scripts/lib/outage-class.mjs`; `scripts/check-outage-class.mjs` re-derives it.
 */
import RECORD from "../../../../data/host-liveness/outage-themonexus-2026-12-18.json";

export type OutageHostClass = "outage" | "dead" | "unknown";
export type OutageReprobeState = "cleared" | "still-outage" | "dead" | "not-reprobed" | "unknown";

export interface OutageHostRow {
  host: string;
  class: OutageHostClass;
  measuredOutage: boolean;
  reprobeState: OutageReprobeState;
  dead: boolean;
  notDead: boolean;
  live: boolean;
  liveFrom: "latest-probe";
  liveProbeStatus: number | null;
  liveProbeAt: string | null;
  observatoryLastCheck: { httpStatus?: number; at?: string } | null;
  rootStatus: number | null;
  discoveryStatus: number | null;
  discovery: Record<string, number> | null;
  discoveryAllUp: boolean;
  paidRouteUrl: string | null;
  paidRouteStatus: number | null;
  first5xxDate: string | null;
  last402Date: string | null;
  origin: string | null;
  payee: string | null;
  reprobe: { at: string | null; paidRouteStatus: number | null; rootStatus: number | null; discoveryStatus: number | null } | null;
}

export interface OutageClassSummary {
  hosts: number;
  outage: number;
  dead: number;
  unknown: number;
  cleared: number;
  stillOutage: number;
  origins: string[];
  originCount: number;
  payees: string[];
  payeeCount: number;
  first5xxDate: string | null;
  last402Date: string | null;
}

export interface OutageClassRecord {
  schema: string;
  id: string;
  measuredOn: string;
  probedAt: string;
  source: string;
  statement: string;
  origin: string;
  payee: string;
  first5xxDate: string;
  last402Date: string;
  note: string;
  hosts: Record<string, unknown>[];
  reprobes: { at: string; measuredOn: string; source?: string; method?: string; results: Record<string, unknown> }[];
}

export const OUTAGE_THEMONEXUS = RECORD as unknown as OutageClassRecord;

export const OUTAGE_STATEMENT = OUTAGE_THEMONEXUS.statement;

export const OUTAGE_CLASS_LABELS: Record<OutageHostClass, string> = {
  outage: "Outage",
  dead: "Dead",
  unknown: "Unknown",
};

export const OUTAGE_REPROBE_LABELS: Record<OutageReprobeState, string> = {
  cleared: "Cleared · 402 again",
  "still-outage": "Still outage",
  dead: "Dead",
  "not-reprobed": "Not re-probed",
  unknown: "Unknown",
};

const status = (value: unknown): number | null =>
  value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
const is5xx = (value: number | null): boolean => typeof value === "number" && value >= 500 && value < 600;
const isUpRoot = (value: number | null): boolean =>
  typeof value === "number" && ((value >= 200 && value < 300) || value === 402 || value === 403);

export const DISCOVERY_FILES = ["/llms.txt", "/openapi.json", "/.well-known/x402"] as const;

export function discoveryAllUp(discovery: Record<string, unknown> | null | undefined): boolean {
  if (!discovery || typeof discovery !== "object") return false;
  return DISCOVERY_FILES.every((file) => status(discovery[file]) === 200);
}

/** The newest re-probe of the record, by its timestamp. */
export function latestReprobe(record: OutageClassRecord = OUTAGE_THEMONEXUS): OutageClassRecord["reprobes"][number] | null {
  const list = Array.isArray(record.reprobes) ? record.reprobes : [];
  if (list.length === 0) return null;
  return [...list].sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? ""))).at(-1) ?? null;
}

/**
 * The class as rows with the newest re-probe folded in. Mirrors classifyOutageHost in
 * scripts/lib/outage-class.mjs; the guard runs both over the same record and fails if they disagree.
 */
export function outageRows(record: OutageClassRecord = OUTAGE_THEMONEXUS): OutageHostRow[] {
  const reprobe = latestReprobe(record);
  const results = reprobe?.results && typeof reprobe.results === "object" ? reprobe.results : {};
  return (Array.isArray(record.hosts) ? record.hosts : []).map((raw) => {
    const row = raw as Record<string, any>;
    const host = String(row.host ?? "").trim().toLowerCase();
    const rootStatus = status(row.rootStatus);
    const discoveryStatus = status(row.discoveryStatus);
    const discovery = row.discovery && typeof row.discovery === "object" ? row.discovery : null;
    const paid = row.paidRoute && typeof row.paidRoute === "object" ? row.paidRoute : {};
    const paidStatus = status(paid.status ?? row.paidStatus ?? row.paidRouteStatus);
    const folded = results[host] && typeof results[host] === "object" ? { at: reprobe?.at ?? null, ...results[host] } : row.reprobe ?? null;
    const reprobePaid = status(folded?.paidRouteStatus);
    const reprobeRoot = status(folded?.rootStatus);
    const reprobeDiscovery = status(folded?.discoveryStatus);
    const reprobeState: OutageReprobeState =
      !folded
        ? "not-reprobed"
        : reprobePaid === 402
          ? "cleared"
          : reprobeRoot === 404 && reprobeDiscovery === 404
            ? "dead"
            : is5xx(reprobePaid)
              ? "still-outage"
              : "unknown";
    const observatoryLastCheck = row.observatoryLastCheck ?? null;
    const discoveryUp = discoveryAllUp(discovery) || discoveryStatus === 200;
    const rootGone = rootStatus === 404;
    const discoveryGone = discoveryStatus === 404 || (discovery !== null && status(discovery["/.well-known/x402"]) === 404);
    const measuredOutage = is5xx(paidStatus) && (isUpRoot(rootStatus) || discoveryUp) && !(rootGone && discoveryGone);
    const klass: OutageHostClass = rootGone && discoveryGone && !measuredOutage ? "dead" : measuredOutage ? "outage" : "unknown";
    const dead = klass === "dead" || reprobeState === "dead";
    return {
      host,
      class: klass,
      measuredOutage,
      reprobeState,
      dead,
      notDead: !dead,
      live: paidStatus === 402,
      liveFrom: "latest-probe",
      liveProbeStatus: paidStatus,
      liveProbeAt: paid.at ?? row.probedAt ?? null,
      observatoryLastCheck,
      rootStatus,
      discoveryStatus,
      discovery,
      discoveryAllUp: discoveryAllUp(discovery),
      paidRouteUrl: paid.url ?? null,
      paidRouteStatus: paidStatus,
      first5xxDate: row.first5xxDate ?? null,
      last402Date: row.last402Date ?? null,
      origin: row.origin ?? null,
      payee: row.payee ?? null,
      reprobe: folded
        ? { at: folded.at ?? null, paidRouteStatus: reprobePaid, rootStatus: reprobeRoot, discoveryStatus: reprobeDiscovery }
        : null,
    };
  });
}

export function outageSummary(rows: OutageHostRow[] = outageRows()): OutageClassSummary {
  const origins = [...new Set(rows.map((row) => row.origin).filter((value): value is string => Boolean(value)))].sort();
  const payees = [...new Set(rows.map((row) => row.payee).filter((value): value is string => Boolean(value)))].sort();
  const max = (list: (string | null)[]) => {
    const clean = list.filter((value): value is string => Boolean(value));
    return clean.length === 0 ? null : [...clean].sort().at(-1) ?? null;
  };
  return {
    hosts: rows.length,
    outage: rows.filter((row) => row.class === "outage").length,
    dead: rows.filter((row) => row.class === "dead").length,
    unknown: rows.filter((row) => row.class === "unknown").length,
    cleared: rows.filter((row) => row.reprobeState === "cleared").length,
    stillOutage: rows.filter((row) => row.reprobeState === "still-outage").length,
    origins,
    originCount: origins.length,
    payees,
    payeeCount: payees.length,
    first5xxDate: max(rows.map((row) => row.first5xxDate)),
    last402Date: max(rows.map((row) => row.last402Date)),
  };
}

const COUNT = new Intl.NumberFormat("en-US");

/** The one sentence: six hosts, one origin, one payee, outage not dead, with the dates. */
export function outageSentence(rows: OutageHostRow[] = outageRows()): string {
  const s = outageSummary(rows);
  return (
    `${COUNT.format(s.hosts)} themonexus.com host${s.hosts === 1 ? "" : "s"} on one origin (${s.origins[0] ?? "unknown"}) and ` +
    `one payee (${s.payees[0] ?? "unknown"}) were 402 by ${s.last402Date ?? "an unrecorded date"} and 5xx from ` +
    `${s.first5xxDate ?? "an unrecorded date"}: ${COUNT.format(s.outage)} are an outage (root and all three discovery files ` +
    `still serve), ${COUNT.format(s.dead)} are dead and ${COUNT.format(s.unknown)} unknown.`
  );
}

/**
 * The live-flag sentence, derived from the rows: the first host whose observatory lastCheck says 402
 * while its latest probe does not. On this record that is terminal.themonexus.com (12-07 402 vs 502).
 */
export function outageLiveFlagSentence(rows: OutageHostRow[] = outageRows()): string {
  const row = rows.find(
    (entry) => status(entry.observatoryLastCheck?.httpStatus) === 402 && entry.liveProbeStatus !== 402,
  );
  if (!row) return "";
  return (
    `${row.host}'s live flag comes from its paid-route probe (${row.liveProbeStatus} on ` +
    `${String(row.liveProbeAt ?? "an unrecorded date").slice(0, 10)}), not the ` +
    `${String(row.observatoryLastCheck?.at ?? "undated").slice(0, 10)} lastCheck that still says 402: ` +
    `a frozen record date is not a liveness verdict.`
  );
}

/** The rows that carried a 5xx paid route and a serving root/discovery, for the table. */
export function measuredOutageRows(rows: OutageHostRow[] = outageRows()): OutageHostRow[] {
  return rows.filter((row) => row.measuredOutage);
}

export function shortAddress(value: string | null): string {
  if (!value) return "none";
  return value.length <= 16 ? value : `${value.slice(0, 6)}…${value.slice(-4)}`;
}
