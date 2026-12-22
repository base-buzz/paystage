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
   * `false` means the page is real but must not be offered to a crawler — it answers 401, or it is a private surface. Absent
   * means indexable. Used for pages that are genuinely private; `/sellers` is the public seller table on the board host (#1159).
   */
  indexable?: boolean;
}

export interface BoardSite {
  host: string;
  name: string;
  issueTemplate: string;
  sellerPattern: string;
  sellerFile: string;
  hostPattern?: string;
  hostFile?: string;
  /** The payee page pattern (#1164), kept beside the seller card so the guard can require both. */
  payeePattern?: string;
  payeeFile?: string;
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

/** The canonical path of a host's published-route page (#1291). */
export function routeHostPath(host: string): string {
  return `/host/${encodeURIComponent(host.trim().toLowerCase())}`;
}

/** The canonical path of a payee page. EVM addresses are lower-case; other address spellings are preserved. */
export function payeePath(address: string): string {
  const clean = address.trim();
  const canonical = /^0x[0-9a-fA-F]{40}$/.test(clean) ? clean.toLowerCase() : clean;
  return `/p/${encodeURIComponent(canonical)}`;
}

/** The canonical path of a payer card (#1352/#1375). */
export function payerPath(address: string): string {
  return `/payer/${address.toLowerCase()}`;
}

/** An absolute URL on the board's own host, never a visitor's host — canonical links must not follow a proxy. */
export function boardUrl(path: string): string {
  return `${BOARD_SITE.host}${path === "/" ? "/" : path}`;
}
