import { readBoard } from "@/lib/board";
import { BOARD_PAGES, BOARD_SITE, boardUrl, sellerPath } from "@/lib/board-site";
import { FLEET_SELLERS } from "@/lib/fleet-sellers";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * `/sitemap.xml` — the pages in `board-site.json` plus a card for every payee currently on the board.
 *
 * The static section comes from the same JSON the nav and `llms.txt` read, so a page cannot be added to the site and
 * forgotten here. Seller cards are appended from the board's own rows; they get a `lastmod` from the board's clock.
 */
export async function GET() {
  const read = await readBoard();
  /**
   * **A page behind auth is not a page a crawler should be invited to.** `indexable: false` in `board-site.json` is the switch,
   * and the same flag drives the per-page `Disallow` in `robots.txt`.
   *
   * `/sellers` is public now (#1159): `middleware.ts` exempts `/sellers` on the board hosts and `next.config.ts` rewrites it
   * to the public seller table, so it is advertised again. A `check-board-sitemap` run fails if any sitemap URL answers 401/404.
   */
  const entries: Array<{ loc: string; lastmod?: string; changefreq: string; priority: string }> = BOARD_PAGES.filter((page) => page.indexable !== false).map(
    (page) => ({
      loc: boardUrl(page.path),
      changefreq: page.changeFrequency,
      priority: page.priority,
    }),
  );

  if (read.ok) {
    const lastmod = new Date(read.board.now).toISOString().slice(0, 10);
    for (const row of read.board.rows) {
      entries.push({
        loc: boardUrl(sellerPath(row.payees[0])),
        lastmod,
        changefreq: "hourly",
        priority: "0.7",
      });
    }
  }

  /* A fleet seller card carries a dated snapshot, so the sitemap can list it even when no board row ranks it. */
  const listed = new Set(entries.map((entry) => entry.loc));
  for (const fleet of FLEET_SELLERS.fleets) {
    const loc = boardUrl(sellerPath(fleet.payee));
    if (listed.has(loc)) continue;
    entries.push({
      loc,
      lastmod: fleet.census.measuredOn,
      changefreq: "daily",
      priority: "0.7",
    });
  }

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (entry) => `  <url>
    <loc>${entry.loc}</loc>${entry.lastmod ? `\n    <lastmod>${entry.lastmod}</lastmod>` : ""}
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`,
  )
  .join("\n")}
</urlset>
`;

  return new Response(body, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=300",
      "x-robots-tag": "noindex",
      "content-location": `${BOARD_SITE.host}/sitemap.xml`,
    },
  });
}
