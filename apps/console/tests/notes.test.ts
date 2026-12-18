import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import NotesPage from "@/app/notes/page";
import NotePage from "@/app/notes/[slug]/page";
import { GET as notesFeed } from "@/app/notes/feed.xml/route";
import {
  NOTES,
  formatNoteDate,
  notesNewestFirst,
  validateNotes,
  type NoteEntry,
} from "@/lib/notes";
import { buildNotesFeed } from "@/lib/notes-feed";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * #1177 — `/notes` is a writing surface with four hard properties:
 *  1. every entry has a title, a date and at least one claim bound to a file or a check;
 *  2. the index and the RSS feed are ordered newest first;
 *  3. each bound path exists in the repository;
 *  4. an entry with no date fails the validator (and therefore the tests and the build).
 */
describe("/notes registry", () => {
  it("validates every entry and keeps the checklist as the opening entry", () => {
    expect(() => validateNotes(NOTES)).not.toThrow();
    expect(notesNewestFirst()[0].slug).toBe("before-you-pay-an-x402-seller");
    expect(notesNewestFirst()[0].format).toBe("checklist");
  });

  it("gives every entry a title, a real date and at least one bound claim", () => {
    for (const entry of NOTES) {
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isFinite(Date.parse(`${entry.date}T00:00:00.000Z`))).toBe(true);
      expect(entry.claims.length).toBeGreaterThan(0);
      for (const claim of entry.claims) {
        expect(claim.statement.trim().length).toBeGreaterThan(0);
        expect(["file", "check"]).toContain(claim.boundTo.kind);
        expect(claim.boundTo.path.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("fails when an entry has no date", () => {
    const { date: _omitted, ...withoutDate } = NOTES[0];
    expect(() => validateNotes([withoutDate as NoteEntry])).toThrow(/missing a date/i);
    expect(() => validateNotes([{ ...NOTES[0], date: "" }])).toThrow(/missing a date/i);
    expect(() => buildNotesFeed([withoutDate as NoteEntry])).toThrow(/missing a date/i);
  });

  it("fails on a date that is not a real calendar day", () => {
    expect(() => validateNotes([{ ...NOTES[0], date: "2026-02-31" }])).toThrow(/real calendar date/i);
  });

  it("binds every claim to a file or check that exists in the repository", () => {
    const missing: string[] = [];
    for (const entry of NOTES) {
      for (const claim of entry.claims) {
        const full = join(REPO_ROOT, claim.boundTo.path);
        if (!existsSync(full) || !statSync(full).isFile()) {
          missing.push(`${entry.slug}: ${claim.boundTo.kind} ${claim.boundTo.path}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("/notes page", () => {
  it("lists entries newest at the top with their dates and a feed link", () => {
    const html = renderToStaticMarkup(createElement(NotesPage));
    const renderedSlugs = [...html.matchAll(/data-note-slug="([^"]+)"/g)].map((match) => match[1]);
    const renderedDates = [...html.matchAll(/data-note-date="([^"]+)"/g)].map((match) => match[1]);
    const expected = notesNewestFirst();

    expect(renderedSlugs).toEqual(expected.map((entry) => entry.slug));
    expect(renderedDates).toEqual(expected.map((entry) => entry.date));
    expect([...renderedDates].sort().reverse()).toEqual(renderedDates);
    expect(html).toContain('href="/notes/feed.xml"');
    expect(html).toContain(formatNoteDate(expected[0].date));
  });

  it("renders an entry page with every claim and its bound file or check", async () => {
    const entry = notesNewestFirst()[0];
    const page = await NotePage({ params: Promise.resolve({ slug: entry.slug }) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain(`data-note-entry="${entry.slug}"`);
    expect(html).toContain(`data-note-date="${entry.date}"`);
    expect(html).toContain("data-claim-bound-kind=\"file\"");
    expect(html).toContain("data-claim-bound-kind=\"check\"");
    for (const claim of entry.claims) {
      expect(html).toContain(claim.boundTo.path);
    }
  });
});

describe("/notes/feed.xml", () => {
  it("serves RSS with every entry newest first and a date on each item", async () => {
    const response = await notesFeed();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type") ?? "").toMatch(/application\/rss\+xml/i);
    const xml = await response.text();

    expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain('<atom:link href="https://paystage.xyz/notes/feed.xml" rel="self"');

    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((match) => match[1]);
    const expected = notesNewestFirst();
    expect(items).toHaveLength(expected.length);

    items.forEach((item, index) => {
      expect(item).toContain(`https://paystage.xyz/notes/${expected[index].slug}`);
      expect(item).toMatch(/<pubDate>[^<]+<\/pubDate>/);
      expect(item).toMatch(/<title>[^<]+<\/title>/);
      expect(item).toContain(expected[index].claims[0].boundTo.path);
    });

    const feedOrder = [...xml.matchAll(/<link>https:\/\/paystage\.xyz\/notes\/([^<]+)<\/link>/g)].map(
      (match) => match[1],
    );
    expect(feedOrder).toEqual(expected.map((entry) => entry.slug));
  });
});
