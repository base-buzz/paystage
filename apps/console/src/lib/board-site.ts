import site from "@/lib/board-site.json";

/**
 * 402board's public identity and page inventory.
 *
 * One JSON file is the source for the nav, `sitemap.xml`, `robots.txt`, `llms.txt` and `scripts/check-board-site.mjs`.
 * A page that is added but not advertised, or advertised but not built, is then a single-file change that the guard can
 * read instead of a prose promise three files have to remember.
 */
export interface BoardSitePage {
  path: string;
  file: string;
  title: string;
  description: string;
  priority: string;
  changeFrequency: string;
  navLabel: string | null;
  cta?: boolean;
  /**
   * `false` means the page is real but must not be offered to a crawler — e.g. it answers 401 or is a private surface. Absent means
   * indexable. Added 2026-12-14 when `/sellers` was briefly hidden while it answered 401; #1159 un-gated it on the board hosts.
   */
  indexable?: boolean;
}

export interface BoardSite {
  host: string;
  name: string;
  issueTemplate: string;
  sellerPattern: string;
  sellerFile: string;
  pages: BoardSitePage[];
}

export const BOARD_SITE = site as BoardSite;
export const BOARD_PAGES = BOARD_SITE.pages;
export const BOARD_NAV = BOARD_PAGES.filter((page) => page.navLabel !== null);
export const BOARD_CTA = BOARD_PAGES.find((page) => page.cta) ?? BOARD_PAGES.find((page) => page.path === "/list");

/** The canonical path of a seller card. Lower-case because the payee comparison is lower-case everywhere. */
export function sellerPath(address: string): string {
  return `/seller/${address.toLowerCase()}`;
}

/** An absolute URL on the board's own host, never a visitor's host — canonical links must not follow a proxy. */
export function boardUrl(path: string): string {
  return `${BOARD_SITE.host}${path === "/" ? "/" : path}`;
}
