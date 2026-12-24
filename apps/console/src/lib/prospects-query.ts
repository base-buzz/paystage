import "server-only";

/**
 * The one place the Prospects SQL lives.
 *
 * The admin page and `GET /api/prospects` both call this, so the query, the sort whitelist and the label (`hits_are_proxy`) exist once
 * rather than in a route handler and a component that quietly disagree. It reads Postgres through PostgREST with the service key — the
 * Worker has no TCP client — and the row type is the table's shape, not a JSON file's.
 *
 * The decision this implements (2026-12-11): no JSON snapshot in the tree as a data source; the page reads the table, so it can join
 * `events.demand_host`, which a committed file never can.
 *
 * The join (#1011) is a second, bounded read of `events` where `decision = 'unserved'` (written by #1010): one row per refused request that
 * named a host, never a payer. It follows the same PostgREST helper and the same service key as `board.ts` and `admin-overview.ts` — the
 * console's existing read path — rather than adding a client or a view.
 */
import { conversionForHost, readProspectConversion } from "./prospect-conversion";
import type { HostConversion } from "./prospect-conversion-model";
import { categoriesForProduct } from "./product-sources";
import { selectRows, selectRowsStrict, type SelectResult } from "./supabase";
import { normalizeSource, type ProvenanceLabel } from "./provenance";

export interface ProspectRow {
  host: string;
  rank: number;
  name: string;
  category: string;
  dataset: string;
  landing: string | null;
  ease: string | null;
  domain_payers_7d: number | null;
  upper_bound_usd_7d: number | null;
  hits_are_proxy: boolean;
  generated_on: string;
  verdict: string | null;
  verdict_note: string | null;
  /** The detection evidence the list carries: how the source was found to have no API, and when. */
  detection: Record<string, unknown> | null;
  country: string | null;
  region: string | null;
  region_basis: string | null;
  jurisdiction_level: string | null;
  http_status: number | null;
  evidence_date: string | null;
  access_route: string | null;
  monetise_class: string | null;
  canonical_publisher: boolean | null;
}

/**
 * The chase rule, verbatim. It is a decision about a person's time, so it is printed rather than paraphrased: two requests on two separate
 * UTC days inside the fortnight, not two requests and not two calls on one busy afternoon.
 */
export const CHASE_RULE = "≥2 requests on ≥2 distinct UTC days in 14";
export const CHASE_WINDOW_DAYS = 14;

/**
 * Provenance we caused on purpose is not demand. `events.source` canonicalises to four labels; `normalizeSource` folds
 * `LEGACY_SOURCE_LABELS` (listed and mapped in `provenance.ts`) onto the same vocabulary so an old row cannot leak our
 * own traffic into the count.
 */
export const EXCLUDED_DEMAND_SOURCES: ReadonlySet<ProvenanceLabel> = new Set<ProvenanceLabel>([
  "our-probe",
  "dev-loadgen",
  "operator-agent",
]);

/** PostgREST filter mirroring `EXCLUDED_DEMAND_SOURCES`; the in-memory filter stays authoritative for legacy spellings. */
const EXCLUDED_DEMAND_SOURCES_FILTER = "source=not.in.(our-probe,dev-loadgen,operator-agent)";

/** A larger cap than the 14-day unserved population should ever need; hitting it is a named failure, not a floor presented as a total. */
const MAX_UNSERVED_ROWS = 5_000;

export type ChaseCondition = "fewer_than_two_requests" | "single_utc_day" | "chased";

export interface HostDemand {
  host: string;
  /** Requests in the chase window, from a successful read. Never `null`; an unreadable log is not a zero. */
  requests: number;
  /** Latest request in the window, ISO-8601 UTC. */
  last_seen: string;
  distinct_utc_days: number;
  chase_condition: ChaseCondition;
  chased: boolean;
}

export interface UnservedEvent {
  demand_host?: string | null;
  ts?: string | null;
  source?: string | null;
}

export type UnservedDemandRead =
  | {
      ok: true;
      byHost: ReadonlyMap<string, HostDemand>;
      window_start: string;
      read_at: string;
      query: string;
    }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable" | "too_large" };

/** The fields the list and the detail card render beside a prospect; `null` means the log could not be read. */
export interface HostDemandView {
  requests: number | null;
  last_seen: string | null;
  chase_condition: ChaseCondition | null;
  chased: boolean | null;
}

/**
 * Group unserved events by host and decide the chase condition inside the 14-day window.
 *
 * Pure, so the two fixtures that matter — 2 requests on one UTC day, and 2 on two — are decided without a database. Rows outside the window,
 * rows with no host and rows from our own probes/loadgen/operator-agent contribute nothing.
 */
export function summariseUnserved(
  rows: readonly UnservedEvent[],
  now: Date = new Date(),
  windowDays: number = CHASE_WINDOW_DAYS,
): Map<string, HostDemand> {
  const nowMs = now.getTime();
  const windowStartMs = nowMs - windowDays * 86_400_000;
  const groups = new Map<string, { host: string; requests: number; lastSeenMs: number; days: Set<string> }>();

  for (const row of rows) {
    const host = (row.demand_host ?? "").trim().toLowerCase();
    if (!host) continue;
    if (EXCLUDED_DEMAND_SOURCES.has(normalizeSource(row.source))) continue;
    const at = Date.parse(row.ts ?? "");
    if (!Number.isFinite(at) || at < windowStartMs || at > nowMs) continue;

    const day = new Date(at).toISOString().slice(0, 10);
    const group = groups.get(host);
    if (group) {
      group.requests += 1;
      group.lastSeenMs = Math.max(group.lastSeenMs, at);
      group.days.add(day);
    } else {
      groups.set(host, { host, requests: 1, lastSeenMs: at, days: new Set([day]) });
    }
  }

  const result = new Map<string, HostDemand>();
  for (const [host, group] of groups) {
    const distinctUtcDays = group.days.size;
    const chased = group.requests >= 2 && distinctUtcDays >= 2;
    const chaseCondition: ChaseCondition =
      group.requests < 2 ? "fewer_than_two_requests" : distinctUtcDays >= 2 ? "chased" : "single_utc_day";
    result.set(host, {
      host,
      requests: group.requests,
      last_seen: new Date(group.lastSeenMs).toISOString(),
      distinct_utc_days: distinctUtcDays,
      chase_condition: chaseCondition,
      chased,
    });
  }
  return result;
}

export function chaseConditionLabel(condition: ChaseCondition): string {
  switch (condition) {
    case "fewer_than_two_requests":
      return `fewer than 2 requests in the last ${CHASE_WINDOW_DAYS} days`;
    case "single_utc_day":
      return "2+ requests but one UTC day";
    case "chased":
      return "2+ requests on 2+ distinct UTC days";
  }
}

/**
 * The count line the detail card prints. Never a bare number: every host carries the threshold verdict, and the singular form is part of the
 * contract (`1 request · below the chase threshold`), because "1 requests" is how a reader learns the renderer never looked at the value.
 */
export function describeRequestCount(requests: number, condition: ChaseCondition): string {
  const verdict = condition === "chased" ? "meets the chase threshold" : "below the chase threshold";
  if (requests === 0) return `no requests in the last ${CHASE_WINDOW_DAYS} days · ${verdict}`;
  return `${requests} request${requests === 1 ? "" : "s"} · ${verdict}`;
}

/** The latest UTC timestamp, rendered in UTC with the unit named rather than in the server's local zone. */
export function formatUtcTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const text = new Date(ms).toISOString();
  return `${text.slice(0, 10)} ${text.slice(11, 16)} UTC`;
}

/** Attach a host's demand to a row without ever turning an unreadable log into `0`. */
export function hostDemandView(read: UnservedDemandRead, host: string): HostDemandView {
  if (!read.ok) return { requests: null, last_seen: null, chase_condition: null, chased: null };
  const demand = read.byHost.get(host.trim().toLowerCase());
  if (!demand) {
    return { requests: 0, last_seen: null, chase_condition: "fewer_than_two_requests", chased: false };
  }
  return {
    requests: demand.requests,
    last_seen: demand.last_seen,
    chase_condition: demand.chase_condition,
    chased: demand.chased,
  };
}

// #1011: the joined demand is part of the list row (declared once, below, beside the conversion state).

/** The join: one narrow read, grouped in memory because PostgREST's aggregate syntax is disabled on the deployed surface. */
export function unservedQuery(now: Date = new Date(), windowDays: number = CHASE_WINDOW_DAYS): string {
  const since = new Date(now.getTime() - windowDays * 86_400_000).toISOString();
  return [
    "select=" + encodeURIComponent("demand_host,ts,source"),
    "decision=eq.unserved",
    "demand_host=not.is.null",
    EXCLUDED_DEMAND_SOURCES_FILTER,
    `ts=gte.${encodeURIComponent(since)}`,
    "order=ts.desc",
    `limit=${MAX_UNSERVED_ROWS}`,
  ].join("&");
}

export async function readUnservedDemand(now: Date = new Date(), windowDays: number = CHASE_WINDOW_DAYS): Promise<UnservedDemandRead> {
  const query = unservedQuery(now, windowDays);
  const read: SelectResult<UnservedEvent> = await selectRowsStrict<UnservedEvent>("events", query);
  if (!read.ok) return { ok: false, reason: read.reason };
  if (read.rows.length >= MAX_UNSERVED_ROWS) return { ok: false, reason: "too_large" };
  return {
    ok: true,
    byHost: summariseUnserved(read.rows, now, windowDays),
    window_start: new Date(now.getTime() - windowDays * 86_400_000).toISOString(),
    read_at: now.toISOString(),
    query,
  };
}

/** Requests first, largest first; ties by rank, then host. A failed read leaves every count null and falls back to rank. */
export function sortProspectRowsByRequests<T extends ProspectRow & HostDemandView>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const ar = a.requests;
    const br = b.requests;
    if (ar === null && br !== null) return 1;
    if (ar !== null && br === null) return -1;
    if (ar !== null && br !== null && ar !== br) return br - ar;
    const aRank = a.rank ?? Number.MAX_SAFE_INTEGER;
    const bRank = b.rank ?? Number.MAX_SAFE_INTEGER;
    if (aRank !== bRank) return aRank - bRank;
    return a.host.localeCompare(b.host);
  });
}

export const PROSPECT_SORTS = ["rank", "payers", "value", "name", "ease", "requests"] as const;
export type ProspectSort = (typeof PROSPECT_SORTS)[number];

export function parseSort(value: string | null | undefined): ProspectSort {
  return PROSPECT_SORTS.includes((value ?? "") as ProspectSort) ? ((value ?? "rank") as ProspectSort) : "rank";
}

/** The sorts PostgREST can order; `requests` is joined in memory, so it has no SQL clause. */
type DbProspectSort = Exclude<ProspectSort, "requests">;

/** Whitelisted order clauses — a sort is never interpolated from user input. */
const ORDER: Record<DbProspectSort, string> = {
  rank: "rank.asc",
  payers: "domain_payers_7d.desc.nullslast",
  value: "upper_bound_usd_7d.desc.nullslast",
  name: "name.asc",
  ease: "ease.asc,rank.asc",
};

export interface ProspectQuery {
  q?: string;
  categories?: readonly string[];
  /** A product slug from the committed category → product map; narrows the list to its source categories. */
  product?: string;
  verdicts?: readonly string[];
  eases?: readonly string[];
  minPayers?: number;
  monetise?: readonly string[];
  sort?: ProspectSort;
  page?: number;
  pageSize?: number;
  /** The clock the 14-day unserved window is measured from; defaults to now. Tests pin it. */
  now?: Date;
}

/**
 * A prospect row plus the mint-conversion state (#1244) and the joined unserved demand (#1011).
 * Conversion is state, not a sort key: the tab does not rank by it; only `requests` sorts, and only by count.
 */
export type ProspectListRow = ProspectRow & HostConversion & HostDemandView;

export interface ProspectPage {
  rows: readonly ProspectListRow[];
  total: number;
  showing: { from: number; to: number };
  configured: boolean;
  /** False when the unserved log could not be read: every `requests` is then `null`, never `0`. */
  demandConfigured: boolean;
}

const PAGE_SIZE = 50;
/** The prospects table is 106 rows; requesting its whole filtered set is cheaper than a second aggregate path PostgREST does not allow. */
const MAX_SORT_ROWS = 1_000;

/** One filter builder for the list and the count, so "showing N of M" can never describe a different set from the rows. */
function filtersFor(input: ProspectQuery): string[] {
  const filters: string[] = [];
  const q = escapeLike((input.q ?? "").trim());
  if (q) {
    filters.push(
      `or=(name.ilike.*${encodeURIComponent(q)}*,host.ilike.*${encodeURIComponent(q)}*,dataset.ilike.*${encodeURIComponent(q)}*)`,
    );
  }
  const list = (values: readonly string[] | undefined) => (values ?? []).filter(Boolean).map((v) => `"${v.replace(/"/g, "")}"`);
  const explicitCats = [...new Set((input.categories ?? []).filter(Boolean))];
  if (input.product) {
    // The reverse edge of the one map: a product's source categories are the categories whose map value includes it.
    const productCats = categoriesForProduct(input.product);
    if (productCats.length === 0) {
      // Unknown product slug: no row can match, and silently ignoring the filter would show the whole table as if it were filtered.
      filters.push(`category=in.("__no_such_product__")`);
    } else {
      const effective = explicitCats.length ? explicitCats.filter((cat) => productCats.includes(cat)) : [...productCats];
      if (effective.length === 0) filters.push(`category=in.("__no_product_overlap__")`);
      else filters.push(`category=in.(${list(effective).join(",")})`);
    }
  } else {
    const cats = list(explicitCats);
    if (cats.length) filters.push(`category=in.(${cats.join(",")})`);
  }
  const verdicts = list(input.verdicts);
  if (verdicts.length) filters.push(`verdict=in.(${verdicts.join(",")})`);
  const eases = list(input.eases);
  if (eases.length) filters.push(`ease=in.(${eases.join(",")})`);
  const mon = list(input.monetise);
  if (mon.length) filters.push(`monetise_class=in.(${mon.join(",")})`);
  if (typeof input.minPayers === "number" && input.minPayers > 0) filters.push(`domain_payers_7d=gte.${Math.trunc(input.minPayers)}`);
  return filters;
}

function escapeLike(v: string): string {
  return v.replace(/[%,()]/g, " ").trim();
}

export async function queryProspects(input: ProspectQuery = {}): Promise<ProspectPage> {
  const page = Math.max(1, Math.trunc(input.page ?? 1));
  const pageSize = Math.min(200, Math.max(1, Math.trunc(input.pageSize ?? PAGE_SIZE)));
  const sort = input.sort ?? "rank";
  const from = (page - 1) * pageSize;

  /** One demand read per list request, so every row and the sort see the same snapshot. */
  const demand = await readUnservedDemand(input.now ?? new Date());
  const decorate = (row: ProspectRow): ProspectRow & HostDemandView => ({ ...row, ...hostDemandView(demand, row.host) });
  const filters = ["select=" + encodeURIComponent(SELECT), ...filtersFor(input)];

  if (sort === "requests") {
    /**
     * A joined count has no PostgREST order clause (`select=...,requests` is not a column and the deployed surface refuses aggregates), so the
     * filtered set is read whole and sorted here. The prospects table is 106 rows; `MAX_SORT_ROWS` is a runaway guard, and the count still comes
     * from `countProspects` so "showing N of M" is unaffected.
     */
    const all = await selectRows<ProspectRow>("prospects", [...filters, `limit=${MAX_SORT_ROWS}`].join("&"));
    if (!all) return { rows: [], total: 0, showing: { from: 0, to: 0 }, configured: false, demandConfigured: demand.ok };
    const conversion = all.length > 0 ? await readProspectConversion(all.map((row) => row.host)) : null;
    const sorted = sortProspectRowsByRequests(
      all.map((row) => ({ ...conversionForHost(conversion, row.host), ...decorate(row) })),
    );
    const rows = sorted.slice(from, from + pageSize);
    const total = await countProspects(input);
    return {
      rows,
      total,
      showing: { from: rows.length ? from + 1 : 0, to: from + rows.length },
      configured: true,
      demandConfigured: demand.ok,
    };
  }

  filters.push(`order=${ORDER[sort]}`, `offset=${from}`, `limit=${pageSize}`);
  const rows = await selectRows<ProspectRow>("prospects", filters.join("&"));
  if (!rows) return { rows: [], total: 0, showing: { from: 0, to: 0 }, configured: false, demandConfigured: demand.ok };
  const conversion = rows.length > 0 ? await readProspectConversion(rows.map((row) => row.host)) : null;
  const decorated: ProspectListRow[] = rows.map((row) => ({
    ...conversionForHost(conversion, row.host),
    ...decorate(row),
  }));
  const total = await countProspects(input);
  return { rows: decorated, total, showing: { from: rows.length ? from + 1 : 0, to: from + rows.length }, configured: true, demandConfigured: demand.ok };
}

/** Every prospect host for the page-level conversion summary across the full 106; null when the table could not be read. */
export async function prospectHosts(): Promise<string[] | null> {
  const rows = await selectRows<{ host: string }>("prospects", "select=host");
  if (!rows) return null;
  return rows.map((row) => row.host).filter((host) => typeof host === "string" && host.trim() !== "");
}

const SELECT =
  "rank,host,name,category,dataset,landing,ease,domain_payers_7d,upper_bound_usd_7d,hits_are_proxy,generated_on,verdict,verdict_note,detection,country,region,region_basis,jurisdiction_level,http_status,access_route,monetise_class,canonical_publisher,evidence_date";

/** Count for "showing N of M" — one head request, no rows transferred. */
export async function countProspects(input: ProspectQuery = {}): Promise<number> {
  const filters: string[] = ["select=host", ...filtersFor(input)];
  const rows = await selectRows<{ host: string }>("prospects", filters.join("&"));
  return rows?.length ?? 0;
}

/** Category counts for the chips — one read of the category column, grouped in memory because the list is 106 rows, not 106k. */
export async function categoryCounts(): Promise<readonly { category: string; count: number }[]> {
  const rows = await selectRows<{ category: string }>("prospects", "select=category");
  if (!rows) return [];
  const map = new Map<string, number>();
  for (const r of rows) map.set(r.category, (map.get(r.category) ?? 0) + 1);
  return [...map.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);
}

export async function prospectByHost(host: string): Promise<ProspectRow | null> {
  const rows = await selectRows<ProspectRow>("prospects", `select=${encodeURIComponent(SELECT)}&host=eq.${encodeURIComponent(host)}&limit=1`);
  return rows?.[0] ?? null;
}

/** Aggregates for the entry page's charts: one read of the columns that group, then counted in memory (106 rows, not 106k). */
export interface ProspectStats {
  total: number;
  /** The newest `generated_on` among the rows, or null when the table was not read. */
  asOf: string | null;
  byCategory: readonly { key: string; count: number }[];
  byRegion: readonly { key: string; count: number }[];
  byVerdict: readonly { key: string; count: number }[];
  byEase: readonly { key: string; count: number }[];
  byMonetise: readonly { key: string; count: number }[];
  demandBuckets: readonly { key: string; count: number }[];
}

export async function prospectStats(): Promise<ProspectStats> {
  interface StatRow {
    category: string;
    region: string | null;
    verdict: string | null;
    ease: string | null;
    domain_payers_7d: number | null;
    monetise_class: string | null;
    generated_on: string | null;
  }
  const rows = await selectRows<StatRow>("prospects", "select=category,region,verdict,ease,domain_payers_7d,monetise_class,generated_on");
  if (!rows) return { total: 0, asOf: null, byCategory: [], byRegion: [], byVerdict: [], byEase: [], byMonetise: [], demandBuckets: [] };
  const count = (key: (r: StatRow) => string) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const k = key(r);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
  };
  let newest = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const at = row.generated_on ? Date.parse(row.generated_on) : Number.NaN;
    if (Number.isFinite(at) && at > newest) newest = at;
  }
  return {
    total: rows.length,
    asOf: Number.isFinite(newest) ? new Date(newest).toISOString() : null,
    byCategory: count((r) => r.category),
    byRegion: count((r) => r.region ?? "not researched"),
    byVerdict: count((r) => r.verdict ?? "unreviewed"),
    byEase: count((r) => (r.ease === "E" ? "easy" : r.ease === "M" ? "medium" : r.ease === "H" ? "hard" : "unknown")),
    byMonetise: count((r) => r.monetise_class ?? "unranked"),
    demandBuckets: count((r) => {
      const n = r.domain_payers_7d ?? 0;
      if (n >= 100) return "100+";
      if (n >= 50) return "50–99";
      if (n >= 25) return "25–49";
      if (n >= 10) return "10–24";
      if (n > 0) return "1–9";
      return "0 / unknown";
    }),
  };
}
