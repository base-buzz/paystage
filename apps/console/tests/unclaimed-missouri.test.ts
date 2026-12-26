import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import UnclaimedPricingPage from "@/app/unclaimed/page";
import {
  MISSOURI_CAP_SENTENCE,
  MISSOURI_FIELDS,
  MISSOURI_GET_URL,
  MISSOURI_MATCH_CAP,
  MISSOURI_PAGE_26_EMPTY,
  MISSOURI_PAGES_FOR_SMITH,
  MISSOURI_PARTITION,
  MISSOURI_PER_PAGE,
  MISSOURI_SINGLE_SURNAME_IS_FULL_LIST,
} from "@/lib/unclaimed-missouri";
import manifest from "@/lib/unclaimed-missouri.generated.json";

/**
 * `/unclaimed` — Missouri's one plain-GET lookup is capped at 250 matches (#1561).
 *
 * The page must state the measured facts (10/page, 25 pages for Smith, 250-match cap, empty
 * page 26) and must never call one surname search a full list of the state's records.
 */
const html = renderToStaticMarkup(createElement(UnclaimedPricingPage));
const text = html
  .replace(/<script[\s\S]*?<\/script>/gi, " ")
  .replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ")
  .replace(/&amp;/gi, "&")
  .replace(/&ldquo;|&rdquo;|&rsquo;|&lsquo;/gi, "'")
  .replace(/\s+/g, " ")
  .trim();

describe("/unclaimed — Missouri's GET lookup is capped at 250 and is not a full list", () => {
  it("carries the measured Missouri lookup manifest", () => {
    expect(manifest.id).toBe("#1561");
    expect(manifest.read_date).toBe("2026-12-17");
    expect(MISSOURI_PER_PAGE).toBe(10);
    expect(MISSOURI_PAGES_FOR_SMITH).toBe(25);
    expect(MISSOURI_MATCH_CAP).toBe(250);
    expect(MISSOURI_CAP_SENTENCE).toBe("Only the first 250 search result matches are listed.");
    expect(MISSOURI_PAGE_26_EMPTY).toBe(true);
    expect(MISSOURI_SINGLE_SURNAME_IS_FULL_LIST).toBe(false);
    expect(MISSOURI_FIELDS).toEqual(["propertyNo", "name", "address", "amount", "coOwner", "claimId"]);
    expect(manifest.only_text_input).toBe("lastName");
    expect(manifest.total_record_count_exposed).toBe(false);
    expect(MISSOURI_GET_URL).toMatch(/SearchIndex\?lastName=Smith/);
    expect(MISSOURI_PARTITION.enumerable_under_cap).toBe(false);
    expect(MISSOURI_PARTITION.bulk_source_needed).toBe(true);
    expect(MISSOURI_PARTITION.self_prefix_trap).toBe(true);
  });

  it("states 10/page, 25 pages for Smith, the 250 cap, the exact sentence and the empty page 26", () => {
    expect(html).toContain("data-missouri-cap");
    expect(html).toContain(MISSOURI_GET_URL.replace(/&/g, "&amp;"));
    expect(text).toContain("10 records per page");
    expect(text).toContain("25 pages");
    expect(text).toContain("250 matches");
    expect(text).toContain(MISSOURI_CAP_SENTENCE);
    expect(text).toContain("Page 26 is empty");
  });

  it("says one surname search is not a full list, and says a bulk source is needed", () => {
    expect(text).toContain("One surname search is not a full list");
    expect(text).toContain("bulk source");
    for (const match of text.matchAll(/full list/gi)) {
      const before = text.slice(Math.max(0, match.index - 40), match.index);
      expect(before).toMatch(/not\s+(?:a\s+)?$/i);
    }
  });

  it("never presents one surname search as the full list or as all records", () => {
    expect(text).not.toMatch(/one surname search (?:is|returns|gives|covers) (?:a |the )?full list/i);
    expect(text).not.toMatch(/a surname search (?:is|returns|gives|covers) (?:a |the )?full list/i);
    expect(text).not.toMatch(/one surname search returns all/i);
    expect(text).not.toMatch(/the 250 (?:matches|records) (?:is|are) the (?:full|complete) list/i);
    expect(text).not.toMatch(/all (?:the )?(?:state's )?records? (?:are )?returned in one surname/i);
  });
});
