import captureJson from "@/lib/host-paid-free.generated.json";

/**
 * #1535 — a host's declared free list stays separate from its paid `resources[]`.
 *
 * The committed capture is the dated 2026-12-17 read of the 8 manifests (of 342) that declare a
 * `free*` field: 143 paid routes, 35 free routes, **0 routes in both lists**. The paid list is the
 * union of the manifest's `resources[]`/`endpoints[]`/`items[]` (or a route answering a 402); the
 * free list is what a `free*` field or a pricing file declares. "Free = not in resources[]" is the
 * bug this module exists to prevent: a host with no free declaration has 0 free routes, not 19.
 *
 * The two lists are never folded into one. A path present in both is a contradiction: it is
 * flagged, each list still shows it, and the host is refused rather than merged. A declared free
 * route that answers a 402 is flagged, not reclassified as paid. A prose `freeTier` is a rate
 * limit, not a route list.
 *
 * The reader, the 8 manifest fixtures and the contradiction fixture live in ops
 * (`bin/lib/free-paid.mjs`, `bin/check-free-paid.mjs`); this file renders the committed capture and
 * adds nothing to it.
 */

export type PaidFreeRoute = {
  method: string;
  path: string;
  source?: string;
  field?: string;
  shape?: string;
  note?: string | null;
};

export type PaidFreeFlag = {
  type: string;
  severity?: string;
  path?: string;
  method?: string;
  status?: number;
  message?: string;
};

export type PaidFreeOverlap = {
  path: string;
  paidMethods?: string[];
  freeMethods?: string[];
  paidSource?: string;
  freeSource?: string;
};

export type PaidFreeRateLimit = {
  text: string;
  kind?: string;
  key?: string;
  source?: string;
  field?: string;
  shape?: string;
};

export type PaidFreeHost = {
  host: string;
  manifestUrl?: string;
  readAt: string;
  paidCount: number;
  freeCount: number;
  overlapCount: number;
  label: string;
  status: string;
  paidSource: string;
  freeSource: string;
  paidSources?: string[];
  freeFields?: string[];
  freeShapes?: string[];
  rateLimit: PaidFreeRateLimit[];
  freeProbe?: { method: string; path: string; status: number } | null;
  freeProbeResults?: { method: string; path: string; status: number }[];
  flags: PaidFreeFlag[];
  overlap: PaidFreeOverlap[];
  paid: PaidFreeRoute[];
  free: PaidFreeRoute[];
};

export type PaidFreeCapture = {
  schema: string;
  readAt: string;
  readDate: string;
  published: string;
  summary?: { totalManifests?: number };
  hosts: PaidFreeHost[];
};

const SCHEMA = "free-paid-overlap/1";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validate the committed capture before it renders. A summary that disagrees with its own lists is
 * a contradiction the reader would show as a clean host, so it fails here instead.
 */
export function readPaidFreeCapture(record: unknown = captureJson): PaidFreeCapture {
  const candidate = record as Partial<PaidFreeCapture> | null;
  if (!candidate || typeof candidate !== "object") throw new Error("host-paid-free: the committed capture is not an object");
  if (candidate.schema !== SCHEMA) throw new Error(`host-paid-free: schema is "${String(candidate.schema)}", expected ${SCHEMA}`);
  if (!DATE.test(String(candidate.readDate ?? ""))) throw new Error("host-paid-free: the capture has no YYYY-MM-DD read date");
  const readDate = String(candidate.readDate);
  if (!candidate.readAt || Number.isNaN(Date.parse(candidate.readAt))) throw new Error("host-paid-free: the capture has no readable readAt");
  if (typeof candidate.published !== "string" || !candidate.published.includes(readDate)) {
    throw new Error("host-paid-free: the published cohort line does not carry the read date");
  }
  if (!Array.isArray(candidate.hosts) || candidate.hosts.length === 0) throw new Error("host-paid-free: hosts[] is missing or empty");
  const seen = new Set<string>();
  for (const host of candidate.hosts) {
    if (!host || typeof host.host !== "string" || host.host.trim() === "") throw new Error("host-paid-free: a host row has no host");
    if (host.host !== host.host.toLowerCase()) throw new Error(`host-paid-free: ${host.host} is not lower-cased`);
    if (seen.has(host.host)) throw new Error(`host-paid-free: duplicate host row ${host.host}`);
    seen.add(host.host);
    for (const key of ["paidCount", "freeCount", "overlapCount"] as const) {
      if (!Number.isInteger(host[key]) || host[key] < 0) throw new Error(`host-paid-free: ${host.host} has no valid ${key}`);
    }
    if (!Array.isArray(host.paid) || !Array.isArray(host.free)) throw new Error(`host-paid-free: ${host.host} has no paid/free list`);
    if (!Array.isArray(host.overlap) || !Array.isArray(host.flags)) throw new Error(`host-paid-free: ${host.host} has no overlap/flags`);
    if (host.overlapCount !== host.overlap.length) {
      throw new Error(`host-paid-free: ${host.host} overlapCount ${host.overlapCount} != overlap list ${host.overlap.length}`);
    }
    if (host.label !== `paid ${host.paidCount} · free ${host.freeCount} · overlap ${host.overlapCount}`) {
      throw new Error(`host-paid-free: ${host.host} label "${host.label}" does not match its counts`);
    }
    if ((host.overlapCount > 0) !== (host.status === "contradiction")) {
      throw new Error(`host-paid-free: ${host.host} status "${host.status}" disagrees with its overlap count`);
    }
    if (typeof host.paidSource !== "string" || typeof host.freeSource !== "string") {
      throw new Error(`host-paid-free: ${host.host} does not name each list's source`);
    }
    const paidPaths = new Set(host.paid.map((route) => route.path));
    const freePaths = new Set(host.free.map((route) => route.path));
    for (const entry of host.overlap) {
      if (!paidPaths.has(entry.path) || !freePaths.has(entry.path)) {
        throw new Error(`host-paid-free: ${host.host} overlap ${entry.path} is not kept in both lists`);
      }
      if (!host.flags.some((flag) => flag.type === "paid-free-overlap" && flag.path === entry.path)) {
        throw new Error(`host-paid-free: ${host.host} overlap ${entry.path} is not flagged`);
      }
    }
    for (const flag of host.flags) {
      if (flag.type === "free-route-answers-402" && !freePaths.has(String(flag.path))) {
        throw new Error(`host-paid-free: ${host.host} 402 flag ${String(flag.path)} is not in the free list`);
      }
    }
  }
  return candidate as PaidFreeCapture;
}

export const PAID_FREE_CAPTURE: PaidFreeCapture = readPaidFreeCapture();
export const PAID_FREE_HOSTS: PaidFreeHost[] = PAID_FREE_CAPTURE.hosts;
const hostIndex = new Map(PAID_FREE_HOSTS.map((entry) => [entry.host, entry]));

export function paidFreeHostFor(host: string | null | undefined): PaidFreeHost | null {
  const clean = host?.trim().toLowerCase();
  return clean ? hostIndex.get(clean) ?? null : null;
}

/** `paid N · free M · overlap K` — the row's summary phrase. */
export function paidFreeSummaryLine(record: PaidFreeHost): string {
  return `paid ${record.paidCount} · free ${record.freeCount} · overlap ${record.overlapCount}`;
}

/** Each list's source, named beside it. */
export function paidFreeSourcesLine(record: PaidFreeHost): string {
  return `paid source: ${record.paidSource} · free source: ${record.freeSource}`;
}

export function paidFreeRouteText(route: PaidFreeRoute): string {
  return `${route.method} ${route.path}`;
}

/** The paths a host declares in both lists (from the overlap rows and the overlap flags). */
export function paidFreeOverlapPaths(record: PaidFreeHost): string[] {
  const paths = new Set<string>();
  for (const entry of record.overlap) if (entry.path) paths.add(entry.path);
  for (const flag of record.flags) if (flag.type === "paid-free-overlap" && flag.path) paths.add(flag.path);
  return [...paths];
}

export function paidFreeRouteOverlap(record: PaidFreeHost, route: PaidFreeRoute): boolean {
  return paidFreeOverlapPaths(record).includes(route.path);
}

export function paidFreeRouteAnswers402(record: PaidFreeHost, route: PaidFreeRoute): PaidFreeFlag | null {
  return record.flags.find((flag) => flag.type === "free-route-answers-402" && flag.path === route.path) ?? null;
}

export type PaidFreeStatus = "separate" | "flagged" | "contradiction";

export function paidFreeStatusLabel(record: PaidFreeHost): PaidFreeStatus {
  if (record.overlapCount > 0 || record.status === "contradiction") return "contradiction";
  if (record.status === "flagged" || record.flags.some((flag) => flag.type === "free-route-answers-402")) return "flagged";
  return "separate";
}

export function paidFreeFlagLabel(flag: PaidFreeFlag): string {
  if (flag.type === "paid-free-overlap") return "in both lists";
  if (flag.type === "free-route-answers-402") return "declared free · answers 402";
  return flag.type;
}

/**
 * One dense line per host for the market tab's table: the summary phrase, each list's source, and
 * the flag state. A host that contradicts itself says so in words rather than a number.
 */
export function paidFreeTableRow(record: PaidFreeHost): {
  host: string;
  label: string;
  paidSource: string;
  freeSource: string;
  status: PaidFreeStatus;
  rateLimit: string | null;
  probe: string | null;
} {
  const status = paidFreeStatusLabel(record);
  return {
    host: record.host,
    label: paidFreeSummaryLine(record),
    paidSource: record.paidSource,
    freeSource: record.freeSource,
    status,
    rateLimit: record.rateLimit.length > 0 ? record.rateLimit.map((entry) => entry.text).join(" · ") : null,
    probe: record.freeProbe ? `${record.freeProbe.method} ${record.freeProbe.path} → ${record.freeProbe.status}` : null,
  };
}

export function paidFreeCohortLine(): string {
  return PAID_FREE_CAPTURE.published;
}

/** The manifest population the 8 free-list hosts were found in (342); the capture states it. */
export function paidFreeManifestTotal(): number {
  return PAID_FREE_CAPTURE.summary?.totalManifests ?? 342;
}

export function paidFreeReadDate(): string {
  return PAID_FREE_CAPTURE.readDate;
}

/** Totals over the capture, re-derived from the rows rather than read from a summary nobody checks. */
export function summarizePaidFreeHosts(hosts: PaidFreeHost[] = PAID_FREE_HOSTS): {
  hosts: number;
  paid: number;
  free: number;
  overlap: number;
  withFree: number;
  withRateLimitProse: number;
  contradictions: number;
} {
  const rows = Array.isArray(hosts) ? hosts : [];
  const sum = (key: "paidCount" | "freeCount" | "overlapCount") => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
  return {
    hosts: rows.length,
    paid: sum("paidCount"),
    free: sum("freeCount"),
    overlap: sum("overlapCount"),
    withFree: rows.filter((row) => row.freeCount > 0).length,
    withRateLimitProse: rows.filter((row) => row.freeCount === 0 && row.rateLimit.length > 0).length,
    contradictions: rows.filter((row) => row.overlapCount > 0 || row.status === "contradiction").length,
  };
}
