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

/** The canonical path of a payer card (#1352/#1375). */
export function payerPath(address: string): string {
  return `/payer/${address.toLowerCase()}`;
}

/** An absolute URL on the board's own host, never a visitor's host — canonical links must not follow a proxy. */
export function boardUrl(path: string): string {
  return `${BOARD_SITE.host}${path === "/" ? "/" : path}`;
}

/**
 * #1732: the intel402 seller record — the paid call a buyer can make at the moment before paying a seller.
 * It is a POST of $0.02 in USDC to `api.paystage.xyz`; `intel402.xyz/seller` documents the body and the curl.
 */
export const INTEL402_SELLER_PRICE = "$0.02";
export const INTEL402_SELLER_BASE = "https://api.paystage.xyz/v1/intel402/seller";
export const INTEL402_SELLER_DOCS = "https://intel402.xyz/seller";

/** The seller record for one host. Lower-case, because the directory joins on the lower-cased host. */
export function intel402SellerUrl(host: string): string {
  return `${INTEL402_SELLER_BASE}?host=${encodeURIComponent(host.trim().toLowerCase())}`;
}
