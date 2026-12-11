import "server-only";

/**
 * The one place the Prospects SQL lives.
 *
 * The admin page and `GET /api/prospects` both call this, so the query, the sort whitelist and the label (`hits_are_proxy`) exist once
 * rather than in a route handler and a component that quietly disagree. It reads Postgres through PostgREST with the service key — the
 * Worker has no TCP client — and the row type is the table's shape, not a JSON file's.
 *
 * The decision this implements (2026-12-11): no JSON snapshot in the tree as a data source; the page reads the table, so it can join
 * `events.demand_host` when #696 lands, which a committed file never can.
 */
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
}

export const PROSPECT_SORTS = ["rank", "payers", "value", "name", "ease"] as const;
export type ProspectSort = (typeof PROSPECT_SORTS)[number];

export function parseSort(value: string | null | undefined): ProspectSort {
  return PROSPECT_SORTS.includes((value ?? "") as ProspectSort) ? ((value ?? "rank") as ProspectSort) : "rank";
}

/** Whitelisted order clauses — a sort is never interpolated from user input. */
const ORDER: Record<ProspectSort, string> = {
  rank: "rank.asc",
  payers: "domain_payers_7d.desc.nullslast",
  value: "upper_bound_usd_7d.desc.nullslast",
  name: "name.asc",
  ease: "ease.asc,rank.asc",
};

export interface ProspectQuery {
  q?: string;
  categories?: readonly string[];
  sort?: ProspectSort;
  page?: number;
  pageSize?: number;
}

export interface ProspectPage {
  rows: readonly ProspectRow[];
  total: number;
  showing: { from: number; to: number };
  configured: boolean;
}

const PAGE_SIZE = 50;

function escapeLike(v: string): string {
  return v.replace(/[%,()]/g, " ").trim();
}

export async function queryProspects(input: ProspectQuery = {}): Promise<ProspectPage> {
  const page = Math.max(1, Math.trunc(input.page ?? 1));
  const pageSize = Math.min(200, Math.max(1, Math.trunc(input.pageSize ?? PAGE_SIZE)));
  const sort = input.sort ?? "rank";
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const filters: string[] = ["select=" + encodeURIComponent(SELECT)];
  const q = escapeLike((input.q ?? "").trim());
  if (q) filters.push(`or=(name.ilike.*${encodeURIComponent(q)}*,host.ilike.*${encodeURIComponent(q)}*,dataset.ilike.*${encodeURIComponent(q)}*)`);
  const cats = (input.categories ?? []).filter(Boolean);
  if (cats.length) filters.push(`category=in.(${cats.map((c) => `"${c.replace(/"/g, "")}"`).join(",")})`);
  filters.push(`order=${ORDER[sort]}`);
  filters.push(`offset=${from}`, `limit=${pageSize}`);

  const rows = await selectRows<ProspectRow>("prospects", filters.join("&"));
  if (!rows) return { rows: [], total: 0, showing: { from: 0, to: 0 }, configured: false };
  const total = await countProspects(input);
  return { rows, total, showing: { from: rows.length ? from + 1 : 0, to: from + rows.length }, configured: true };
}

const SELECT =
  "host,rank,name,category,dataset,landing,ease,domain_payers_7d,upper_bound_usd_7d,hits_are_proxy,generated_on,verdict,verdict_note,detection";

/** Count for "showing N of M" — one head request, no rows transferred. */
export async function countProspects(input: ProspectQuery = {}): Promise<number> {
  const filters: string[] = ["select=host"];
  const q = escapeLike((input.q ?? "").trim());
  if (q) filters.push(`or=(name.ilike.*${encodeURIComponent(q)}*,host.ilike.*${encodeURIComponent(q)}*,dataset.ilike.*${encodeURIComponent(q)}*)`);
  const cats = (input.categories ?? []).filter(Boolean);
  if (cats.length) filters.push(`category=in.(${cats.map((c) => `"${c.replace(/"/g, "")}"`).join(",")})`);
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
