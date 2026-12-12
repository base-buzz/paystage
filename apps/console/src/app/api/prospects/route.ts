import { NextResponse } from "next/server";
import { parseDir, parseSort, queryProspects } from "@/lib/prospects-query";

/**
 * `GET /api/prospects` — the thin read endpoint behind the Prospects page.
 *
 * Same query module the page uses, so the endpoint and the page cannot disagree about the sort whitelist, the filters or the proxy label.
 * Read-only, and gated by the middleware with the same admin session (the console rule: every `/api` route is either named public or covered
 * by `isDevSurfacePath`).
 *
 * Params: `q`, `category` (repeatable), `verdict` (repeatable), `ease` (repeatable), `minPayers`, `sort`, `dir`,
 * `page`, `pageSize`. The table is bounded at 500 rows rather than paginated (guide §2.1).
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const cats = url.searchParams.getAll("category").filter(Boolean);
  const verdicts = url.searchParams.getAll("verdict").filter(Boolean);
  const eases = url.searchParams.getAll("ease").filter(Boolean);
  const minPayers = Number(url.searchParams.get("minPayers") ?? "0") || 0;
  const page = Number(url.searchParams.get("page") ?? "1") || 1;
  const pageSize = Number(url.searchParams.get("pageSize") ?? "500") || 500;
  const sort = parseSort(url.searchParams.get("sort"));

  const result = await queryProspects({
    q: url.searchParams.get("q") ?? "",
    categories: cats,
    verdicts,
    eases,
    minPayers,
    sort,
    dir: parseDir(sort, url.searchParams.get("dir")),
    page,
    pageSize,
  });

  return NextResponse.json(
    {
      rows: result.rows,
      total: result.total,
      showing: result.showing,
      configured: result.configured,
      demandIsProxy: result.rows.every((r) => r.hits_are_proxy),
      source: "postgres:public.prospects",
    },
    { headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
  );
}
