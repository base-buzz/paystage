import "server-only";

/**
 * The one place the Prospects SQL lives.
 *
 * The admin page and `GET /api/prospects` both call this, so the query, the sort whitelist and the label (`hits_are_proxy`) exist once
 * rather than in a route handler and a component that quietly disagree. It reads Postgres through PostgREST with the service key — the
 * Worker has no TCP client — and the row type is the table's shape, not a JSON file's.
 *
 * The decision this implements (2026-12-11): no JSON snapshot in the tree as a data source; the page reads the table, so it can join
 * `events.demand_host`. #1011 does that join for unserved requests (and `last_seen`) for the list and the detail card.
 */
import { conversionForHost, readProspectConversion } from "./prospect-conversion";
import type { HostConversion } from "./prospect-conversion-model";
import { categoriesForProduct } from "./product-sources";
import {
  normaliseDemandHost,
  summariseUnservedEvents,
  unservedEventsQuery,
  UNSERVED_EVENT_MAX_ROWS,
  UNSERVED_EVENT_PAGE_SIZE,
  UNSERVED_WINDOW_DAYS,
  type UnservedDemand,
  type UnservedEventRow,
} from "./prospect-unserved";
import { selectRows } from "./supabase";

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
  /**
   * #1011: unserved intel402 requests that named this host in the last 14 days, joined from
   * `public.events` in memory. Null when the events read failed; a measured zero is `0`.
   * These are **requests, not callers**.
   */
  requests: number | null;
  /** The latest qualifying unserved request timestamp (ISO), or null when there was none or the read failed. */
  last_seen: string | null;
  /** Distinct UTC days carrying at least one qualifying unserved request; null when the read failed. */
  distinct_utc_days: number | null;
}

export const PROSPECT_SORTS = ["rank", "payers", "value", "name", "ease", "requests", "last_seen"] as const;
export type ProspectSort = (typeof PROSPECT_SORTS)[number];

type ProspectDemandSort = "requests" | "last_seen";
type ProspectSqlSort = Exclude<ProspectSort, ProspectDemandSort>;

function isDemandSort(sort: ProspectSort): sort is ProspectDemandSort {
  return sort === "requests" || sort === "last_seen";
}

export function parseSort(value: string | null | undefined): ProspectSort {
  return PROSPECT_SORTS.includes((value ?? "") as ProspectSort) ? ((value ?? "rank") as ProspectSort) : "rank";
}

/** Whitelisted order clauses — a sort is never interpolated from user input. Demand sorts are applied after the join. */
const ORDER: Record<ProspectSqlSort, string> = {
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
}

/** A prospect row plus the mint-conversion state (#1244). Conversion is state, not a sort key: the tab does not rank by it. */
export type ProspectListRow = ProspectRow & HostConversion;

export interface ProspectPage {
  rows: readonly ProspectListRow[];
  total: number;
  showing: { from: number; to: number };
  configured: boolean;
}

export interface UnservedRead {
  ok: boolean;
  byHost: ReadonlyMap<string, UnservedDemand>;
}

/**
 * Read the unserved-demand join for these hosts. The 14-day window and source exclusion are in
 * `unservedEventsQuery`, so the list, the sort and the detail card all ask the same question.
 * Returns `ok: false` on any failed page rather than an empty map that would read as zero demand.
 */
export async function readUnservedDemand(hosts: readonly string[], now: Date = new Date()): Promise<UnservedRead> {
  const unique = [...new Set(hosts.map(normaliseDemandHost).filter(Boolean))];
  if (unique.length === 0) return { ok: true, byHost: new Map() };
  const until = now.toISOString();
  const since = new Date(now.getTime() - UNSERVED_WINDOW_DAYS * 86_400_000).toISOString();
  const rows: UnservedEventRow[] = [];
  for (let offset = 0; ; offset += UNSERVED_EVENT_PAGE_SIZE) {
    const page = await selectRows<UnservedEventRow>("events", unservedEventsQuery(unique, since, until, offset));
    if (!page) return { ok: false, byHost: new Map() };
    rows.push(...page);
    if (page.length < UNSERVED_EVENT_PAGE_SIZE) break;
    if (rows.length >= UNSERVED_EVENT_MAX_ROWS) return { ok: false, byHost: new Map() };
  }
  return { ok: true, byHost: summariseUnservedEvents(rows) };
}

function withUnserved(row: ProspectRow, read: UnservedRead): ProspectRow {
  if (!read.ok) return { ...row, requests: null, last_seen: null, distinct_utc_days: null };
  const demand = read.byHost.get(normaliseDemandHost(row.host));
  return {
    ...row,
    requests: demand?.requests ?? 0,
    last_seen: demand?.last_seen ?? null,
    distinct_utc_days: demand?.distinct_utc_days ?? 0,
  };
}

function sortByDemand(rows: ProspectRow[], sort: ProspectDemandSort): void {
  rows.sort((a, b) => {
    if (sort === "requests") {
      const diff = (b.requests ?? -1) - (a.requests ?? -1);
      if (diff !== 0) return diff;
    } else {
      const aAt = a.last_seen ? Date.parse(a.last_seen) : Number.NaN;
      const bAt = b.last_seen ? Date.parse(b.last_seen) : Number.NaN;
      const aValue = Number.isFinite(aAt) ? aAt : Number.NEGATIVE_INFINITY;
      const bValue = Number.isFinite(bAt) ? bAt : Number.NEGATIVE_INFINITY;
      if (aValue !== bValue) return bValue - aValue;
    }
    return a.rank - b.rank || a.host.localeCompare(b.host);
  });
}

const PAGE_SIZE = 50;
/** The prospects table is 106 rows; a demand sort scans all of them, bounded so a bad filter cannot read forever. */
const FULL_SCAN_LIMIT = 1_000;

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

  if (isDemandSort(sort)) {
    // `requests` and `last_seen` live on `events`, not on `prospects`, so the full filtered list is
    // joined and sorted here before the page is cut. The table has 106 rows; FULL_SCAN_LIMIT bounds it.
    const filterParts: string[] = ["select=" + encodeURIComponent(SELECT), ...filtersFor(input)];
    filterParts.push("order=rank.asc", `limit=${FULL_SCAN_LIMIT}`);
    const rows = await selectRows<ProspectRow>("prospects", filterParts.join("&"));
    if (!rows) return { rows: [], total: 0, showing: { from: 0, to: 0 }, configured: false };
    const demand = await readUnservedDemand(rows.map((row) => row.host));
    const joined = rows.map((row) => withUnserved(row, demand));
    sortByDemand(joined, sort);
    const pageRows = joined.slice(from, from + pageSize);
    const conversion = pageRows.length > 0 ? await readProspectConversion(pageRows.map((row) => row.host)) : null;
    const decorated: ProspectListRow[] = pageRows.map((row) => ({
      ...conversionForHost(conversion, row.host),
      ...row,
    }));
    return {
      rows: decorated,
      total: joined.length,
      showing: { from: joined.length ? from + 1 : 0, to: from + pageRows.length },
      configured: true,
    };
  }

  const filters: string[] = ["select=" + encodeURIComponent(SELECT), ...filtersFor(input)];
  filters.push(`order=${ORDER[sort]}`, `offset=${from}`, `limit=${pageSize}`);

  const rows = await selectRows<ProspectRow>("prospects", filters.join("&"));
  if (!rows) return { rows: [], total: 0, showing: { from: 0, to: 0 }, configured: false };
  const demand = await readUnservedDemand(rows.map((row) => row.host));
  const joined = rows.map((row) => withUnserved(row, demand));
  const conversion = joined.length > 0 ? await readProspectConversion(joined.map((row) => row.host)) : null;
  const decorated: ProspectListRow[] = joined.map((row) => ({
    ...conversionForHost(conversion, row.host),
    ...row,
  }));
  const total = await countProspects(input);
  return { rows: decorated, total, showing: { from: joined.length ? from + 1 : 0, to: from + joined.length }, configured: true };
}

/** Every prospect host for the page-level conversion summary across the full 106; null when the table could not be read. */
export async function prospectHosts(): Promise<string[] | null> {
  const rows = await selectRows<{ host: string }>("prospects", "select=host");
  if (!rows) return null;
  return rows.map((row) => row.host).filter((host) => typeof host === "string" && host.trim() !== "");
}

const SELECT =
  "host,name,category,dataset,landing,ease,domain_payers_7d,upper_bound_usd_7d,hits_are_proxy,generated_on,verdict,verdict_note,detection,country,region,region_basis,jurisdiction_level,http_status,access_route,monetise_class,canonical_publisher,evidence_date";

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
  const row = rows?.[0];
  if (!row) return null;
  return withUnserved(row, await readUnservedDemand([row.host]));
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
