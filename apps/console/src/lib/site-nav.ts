/**
 * #1259 — one header, a per-property nav, and an explicit opt-in.
 *
 * `SiteHeader` used to serve every host with the PayStage marketing nav; mint402.xyz rewrote each link to
 * `https://paystage.xyz…` so the funnel's header matched the parent site — every link left the product.
 * The rule now is inverted: **a host serves no shared nav unless it is named here with its own nav**. A new
 * property that needs this app does not inherit PayStage's chrome; it adds itself to `SITE_HOSTS` and writes
 * its own short nav (four links and a brand), or it gets no header at all (402board and the402pump).
 *
 * The only cross-host link a nav may carry is an explicit attribution link (`attribution`, e.g. "PayStage"),
 * which the check (`apps/console/tests/site-nav.test.ts`) accepts by name and nothing else.
 */
export type SiteProperty = "paystage" | "mint402";

export interface SiteNavLink {
  /** English label. */
  label: string;
  /** Chinese label on the paystage site; absent on the other properties. */
  zh?: string;
  /** A same-host path (relative href), or the attribution link. */
  href: string;
}

export interface SiteNavAttribution {
  label: string;
  href: string;
}

export interface SiteNav {
  brand: string;
  /** The brand link's href; a same-host path. */
  home: string;
  /** The primary nav, in order. */
  links: SiteNavLink[];
  /** The one cross-host link a property may carry: an explicit attribution, never a nav destination. */
  attribution: SiteNavAttribution | null;
}

export const SITE_NAV: Record<SiteProperty, SiteNav> = {
  paystage: {
    brand: "PayStage",
    home: "/",
    links: [
      { label: "How it works", zh: "工作原理", href: "/#how" },
      { label: "Why now", zh: "为什么现在", href: "/#why" },
      { label: "For agents", zh: "面向智能体", href: "/#agents" },
      { label: "Lists", zh: "名单", href: "/lists" },
      { label: "Glossary", zh: "术语表", href: "/glossary" },
      { label: "Console", zh: "控制台", href: "/console" },
      { label: "Status", zh: "状态", href: "/status" },
      { label: "Developers", zh: "开发者", href: "/developers" },
      { label: "Dashboard", zh: "仪表盘", href: "/developers/dashboard" },
      { label: "Verify", zh: "验证", href: "/verify" },
    ],
    attribution: null,
  },
  /**
   * mint402.xyz: the seller funnel's own four surfaces, same host — how to mint (the funnel), what it costs
   * (the funnel's price section), the minted list (`/operators`, the hosted + registered endpoint list) and the
   * console (`/console`). One explicit "PayStage" attribution link is the only cross-host href.
   */
  mint402: {
    brand: "mint402",
    home: "/mint",
    links: [
      { label: "How to mint", href: "/mint" },
      { label: "What it costs", href: "/mint#price" },
      { label: "Minted list", href: "/operators" },
      { label: "Console", href: "/console" },
      { label: "Dashboard", href: "/developers/dashboard" },
    ],
    attribution: { label: "PayStage", href: "https://paystage.xyz" },
  },
};

/**
 * The hosts that explicitly opt in to a shared nav. Anything not named here serves no nav: the board
 * (402board.com / .xyz) and the game (the402pump.fun) own their own shells, and a new property must add itself
 * rather than inherit the wrong brand.
 */
export const SITE_HOSTS: Readonly<Record<string, SiteProperty>> = {
  "paystage.xyz": "paystage",
  "www.paystage.xyz": "paystage",
  "mint402.xyz": "mint402",
  "www.mint402.xyz": "mint402",
};

const DEV_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

/** The nav property for a request host, or null when the host has not opted in (no shared nav). */
export function navPropertyForHost(host: string | null | undefined): SiteProperty | null {
  const bare = String(host ?? "").split(":")[0].trim().toLowerCase();
  if (bare === "") return null;
  const named = SITE_HOSTS[bare];
  if (named) return named;
  // Local development and the localhost preview render the paystage site; a deployed host is never localhost.
  if (DEV_HOST.test(String(host ?? "").trim().toLowerCase())) return "paystage";
  return null;
}

/**
 * Nav hrefs that leave the host: an absolute href whose hostname differs from the page's host and is not the
 * declared attribution link. A relative href is always same-host. `https://www.` on the same domain is the same
 * host; another domain is not.
 */
export function crossHostNavLinks(host: string, nav: SiteNav): { label: string; href: string }[] {
  const own = String(host).toLowerCase().replace(/^www\./, "");
  const exempt = nav.attribution?.href ?? null;
  const out: { label: string; href: string }[] = [];
  for (const link of [...nav.links, { label: nav.brand, href: nav.home }]) {
    if (link.href === exempt) continue;
    if (!/^https?:\/\//i.test(link.href)) continue;
    let hrefHost = "";
    try {
      hrefHost = new URL(link.href).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      hrefHost = "<unparseable>";
    }
    if (hrefHost !== own) out.push({ label: link.label, href: link.href });
  }
  return out;
}

/** The hosts the middleware answers on (parsed from its host sets, so the check reads the real map). */
export function checkableHosts(hosts: readonly string[]): string[] {
  return [...new Set(hosts.map((host) => host.toLowerCase()))];
}
