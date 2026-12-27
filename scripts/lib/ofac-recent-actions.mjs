/**
 * OFAC Recent Actions archive join for the SDN address index (#2147).
 *
 * The Federal Register join (#2127/#2142/#2143) reaches 212 of 514 present OFAC SDN
 * addresses. The OFAC Recent Actions archive is where the rest are dated: the site's
 * `/js/recent-actions-list.js` fetches `https://ofac.treasury.gov/recent-actions/index.json`
 * (3,201 entries; 1,944 `sanctions-list-updates`), and each 2019+ sanctions-list-updates page
 * prints `Digital Currency Address - ETH 0x…` / `- XBT …` text. R970 measured 906 such pages
 * for 2019+ covering all 302 addresses the Federal Register does not; with the pre-2019 pages
 * every one of the 514 present SDN addresses appears (514/514).
 *
 * This module reads the archive index, matches the addresses against the page text
 * (whitespace-tolerant, EVM case-insensitive, base58 exact) and records, per address, the
 * page URL, the page date and the page title. The archive date is the page (publication)
 * date, not an action date — pages carry no per-address action date.
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { normaliseNoticeText } from "./fr-ofac-notice.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const ARCHIVE_INDEX_URL = "https://ofac.treasury.gov/recent-actions/index.json";
export const ARCHIVE_BASE_URL = "https://ofac.treasury.gov";
export const ARCHIVE_FIXTURE_DIR = join(ROOT, "scripts", "fixtures", "ofac-recent-actions");

export const ARCHIVE_CATEGORY = "sanctions-list-updates";

/** Keep the sanctions-list-updates entries of the archive index (the only category that prints SDN addresses). */
export function selectArchiveEntries(index) {
  if (!Array.isArray(index)) throw new Error("the Recent Actions index is not a JSON array");
  return index
    .filter((entry) => entry && entry.category === ARCHIVE_CATEGORY && typeof entry.url === "string")
    .map((entry) => ({
      id: String(entry.id ?? ""),
      date: String(entry.date ?? ""),
      title: String(entry.title ?? ""),
      category: entry.category,
      categoryLabel: entry.category_label ?? null,
      url: entry.url.startsWith("http") ? entry.url : `${ARCHIVE_BASE_URL}${entry.url}`,
    }));
}

/** Address matching inside one page's HTML: whitespace-tolerant on the text, EVM case-insensitive, base58 exact. */
export function archivePageMatchers(html) {
  const text = normaliseNoticeText(html);
  const compact = text.replace(/\s+/g, "");
  const lowerCompact = compact.toLowerCase();
  return {
    compactLength: compact.length,
    has(address) {
      const value = String(address ?? "").trim();
      if (!value) return false;
      if (/^0x/i.test(value)) return lowerCompact.includes(value.toLowerCase());
      return compact.includes(value);
    },
    pageText: text,
  };
}

/**
 * Scan archive pages (each `{ url, date, title, html }`) for every target address and return the
 * earliest page per address (by page date, then url). Every matched record carries the page URL,
 * date and title; nothing is inferred.
 */
export function scanArchivePages(targets, pages) {
  const found = new Map();
  const prepared = pages
    .map((page) => ({ page, matchers: archivePageMatchers(page.html ?? "") }))
    .sort((a, b) => String(a.page.date).localeCompare(String(b.page.date)) || String(a.page.url).localeCompare(String(b.page.url)));
  for (const target of targets) {
    const address = String(target.address ?? "").trim();
    if (!address) continue;
    for (const { page, matchers } of prepared) {
      if (!matchers.has(address)) continue;
      found.set(address, {
        address,
        list: target.list ?? "ofac-sdn",
        entity: target.entity ?? null,
        prefix: target.prefix ?? null,
        pageDate: page.date,
        pageUrl: page.url,
        pageTitle: page.title,
      });
      break;
    }
  }
  return found;
}

/** Match one address against a page's HTML (used by the fixtures/tests). */
export function archivePageHasAddress(html, address) {
  return archivePageMatchers(html).has(address);
}
