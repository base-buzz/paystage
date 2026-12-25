import { headers } from "next/headers";
import { ARENA_HOST } from "@/lib/arena";

export const dynamic = "force-dynamic";

/**
 * #651: one `/sitemap.xml`, two properties.
 *
 * The game host and PayStage share a Worker, and a static `public/sitemap.xml` cannot know which host it is answering — so the game host
 * used to advertise PayStage's legal pages. This route answers per host: the arena's two pages on `the402pump.fun`, the PayStage
 * inventory everywhere else. The static file was removed for the same reason it could not be fixed in place.
 */
const PAYSTAGE_URLS = `<url>
    <loc>https://paystage.xyz/</loc>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
<url>
    <loc>https://paystage.xyz/console</loc>
    <changefreq>daily</changefreq>
    <priority>0.7</priority>
  </url>
<url>
    <loc>https://paystage.xyz/status</loc>
    <changefreq>daily</changefreq>
    <priority>0.6</priority>
  </url>
<url>
    <loc>https://paystage.xyz/developers</loc>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
<url>
    <loc>https://paystage.xyz/developers/resources</loc>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
<url>
    <loc>https://paystage.xyz/register</loc>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
<url>
    <loc>https://paystage.xyz/history</loc>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>
<url>
    <loc>https://paystage.xyz/mcp-manifest</loc>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
<url>
    <loc>https://paystage.xyz/unclaimed</loc>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
<url>
    <loc>https://paystage.xyz/categories</loc>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
<url>
    <loc>https://paystage.xyz/catalogue</loc>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>
<url>
    <loc>https://paystage.xyz/notes</loc>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>
<url>
    <loc>https://paystage.xyz/compare/prices</loc>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
<url>
    <loc>https://paystage.xyz/access-barriers</loc>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>
<url>
    <loc>https://paystage.xyz/privacy</loc>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>
<url>
    <loc>https://paystage.xyz/terms</loc>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>
<url>
    <loc>https://paystage.xyz/support</loc>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>
<url>
    <loc>https://paystage.xyz/contact</loc>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>`;

const MINT_URLS = [
  { path: "/", priority: "1.0", changefreq: "weekly" },
  { path: "/corpus", priority: "0.8", changefreq: "weekly" },
  { path: "/policy", priority: "0.5", changefreq: "monthly" },
  { path: "/report", priority: "0.4", changefreq: "monthly" },
  { path: "/mint/register", priority: "0.6", changefreq: "monthly" },
]
  .map(
    (entry) =>
      `  <url>\n    <loc>https://mint402.xyz${entry.path}</loc>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`,
  )
  .join("\n");

const ARENA_URLS = ["/arena", "/arena/tape"]
  .map((path) => `  <url>\n    <loc>${ARENA_HOST}${path}</loc>\n    <changefreq>hourly</changefreq>\n    <priority>${path === "/arena" ? "1.0" : "0.6"}</priority>\n  </url>`)
  .join("\n");

export async function GET() {
  /**
   * `headers()` throws outside a request (a unit test, or a static render). The safe default is the PayStage inventory, because
   * advertising the game's pages on every other host is the exact defect this route exists to end.
   */
  let host = "";
  try {
    host = ((await headers()).get("host") || "").split(":")[0].toLowerCase();
  } catch {
    host = "";
  }
  const onGameHost = host === "the402pump.fun" || host === "www.the402pump.fun";
  const onMintHost = host === "mint402.xyz" || host === "www.mint402.xyz";
  const urls = onGameHost ? ARENA_URLS : onMintHost ? MINT_URLS : PAYSTAGE_URLS;
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8" } });
}
