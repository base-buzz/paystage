import { NextResponse } from "next/server";
import { parseSort, queryProspects } from "@/lib/prospects-query";

/**
 * `GET /api/prospects` — the thin read endpoint behind `/sift/prospects`.
 *
 * Same query module the page uses, so the API and the page cannot disagree about the sort whitelist or the label. Read-only; the admin
 * session is required by the middleware, and this route adds no auth of its own because a second gate is a second thing to get wrong.
 *
 * Params: `q`, `category` (repeatable), `sort` (`rank|payers|value|name|ease`), `page`, `pageSize`.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const categories = url.searchParams.getAll("category").filter(Boolean);
  const result = await queryProspects({
    q: url.searchParams.get("q") ?? "",
    categories,
    sort: parseSort(url.searchParams.get("sort")),
    page: Number(url.searchParams.get("page") ?? "1") || 1,
    pageSize: Number(url.searchParams.get("pageSize") ?? "50") || 50,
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
