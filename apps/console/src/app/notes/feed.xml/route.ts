import { NOTES } from "@/lib/notes";
import { buildNotesFeed } from "@/lib/notes-feed";

export const dynamic = "force-static";

/**
 * `/notes/feed.xml` — the feed a reader or an agent follows instead of polling `/notes`.
 * RSS 2.0, newest first, built from the same validated entries as the page.
 */
export function GET() {
  const body = buildNotesFeed(NOTES);
  return new Response(body, {
    headers: {
      "content-type": "application/rss+xml; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
    },
  });
}
