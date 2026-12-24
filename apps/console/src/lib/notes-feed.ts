import {
  bindingHref,
  bindingLabel,
  formatNoteDate,
  notesNewestFirst,
  notePath,
  validateNotes,
  type NoteEntry,
} from "./notes";

export const NOTES_SITE = "https://paystage.xyz";

function xmlText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function rfc822(date: string): string {
  return new Date(`${date}T00:00:00.000Z`).toUTCString();
}

function itemDescription(entry: NoteEntry): string {
  const claims = entry.claims
    .map(
      (claim, index) =>
        `${index + 1}. ${claim.statement} (${bindingLabel(claim.boundTo)}: ${bindingHref(claim.boundTo)})`,
    )
    .join("\n");
  return `${entry.summary}\n\n${formatNoteDate(entry.date)} · ${entry.format}\n\nClaims and bindings:\n${claims}`;
}

/**
 * Build the RSS 2.0 feed from the same validated entries the `/notes` page renders.
 * Newest first; a missing date throws before a feed with an undated item can be written.
 */
export function buildNotesFeed(entries: readonly NoteEntry[]): string {
  validateNotes(entries);
  const ordered = notesNewestFirst(entries);
  const items = ordered
    .map((entry) => {
      const link = `${NOTES_SITE}${notePath(entry)}`;
      return [
        "    <item>",
        `      <title>${xmlText(entry.title)}</title>`,
        `      <link>${xmlText(link)}</link>`,
        `      <guid isPermaLink="true">${xmlText(link)}</guid>`,
        `      <pubDate>${xmlText(rfc822(entry.date))}</pubDate>`,
        `      <category>${xmlText(entry.format)}</category>`,
        `      <description>${xmlText(itemDescription(entry))}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>PayStage notes</title>
    <link>${NOTES_SITE}/notes</link>
    <description>Measurements and buyer checklists for x402 payments, newest first. Every entry names its date and binds each claim to a repository file or check.</description>
    <language>en</language>
    <atom:link href="${NOTES_SITE}/notes/feed.xml" rel="self" type="application/rss+xml" />
    <lastBuildDate>${xmlText(rfc822(ordered[0].date))}</lastBuildDate>
${items}
  </channel>
</rss>
`;
}
