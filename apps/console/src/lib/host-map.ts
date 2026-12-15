/**
 * Every host this Worker answers on, in one place.
 *
 * `middleware.ts` used to keep these sets privately. The root layout and the host-nav guard need the same
 * answer to "which host is this?" — and a second copy is how the two drift. This module has no imports so the
 * guard script can load it directly with Node's type stripping.
 *
 * The nav opt-in is the other half of the map. A host gets the shared header only when it is named in
 * `SITE_NAV_OPT_IN`; the layout renders none otherwise. A new property therefore has to say which nav it
 * serves (or that it serves none), instead of inheriting PayStage's by falling through a default.
 */

/** The PayStage marketing site. */
export const PAYSTAGE_HOSTS = new Set(["paystage.xyz", "www.paystage.xyz"]);

/** 402board's hosts (#562). Their routes are host-scoped rewrites in `next.config.ts`. */
export const BOARD_HOSTS = new Set(["402board.com", "www.402board.com", "402board.xyz", "www.402board.xyz"]);

/** The game's host: `/arena` is the402pump and it lives here and nowhere else. */
export const PUMP_HOSTS = new Set(["the402pump.fun", "www.the402pump.fun"]);

/** The seller funnel's host (#923). Its apex is rewritten to `/mint` in `next.config.ts`. */
export const MINT_HOSTS = new Set(["mint402.xyz", "www.mint402.xyz"]);

/** sift402.com serves the private dashboard (#668). */
export const SIFT_HOSTS = new Set(["sift402.com", "www.sift402.com"]);

/** The admin host: Sift and the sign-in surface. */
export const ADMIN_HOST = "admin.paystage.xyz";

/** Every host in the middleware host map, once. */
export const HOSTS: readonly string[] = [
  ...new Set([
    ...PAYSTAGE_HOSTS,
    ...BOARD_HOSTS,
    ...PUMP_HOSTS,
    ...MINT_HOSTS,
    ...SIFT_HOSTS,
    ADMIN_HOST,
  ]),
];

export type SiteProperty = "paystage" | "mint402";

/**
 * Hosts that explicitly serve the shared site header, and which property's nav they serve.
 *
 * An absent host gets no shared nav at all. That is the structural inversion #1259 asks for: the layout has
 * no default property, so 402board, the402pump, Sift, the admin host — and any fourth property added to the
 * middleware map — cannot inherit PayStage's marketing nav by omission.
 */
export const SITE_NAV_OPT_IN: Readonly<Record<string, SiteProperty>> = {
  "paystage.xyz": "paystage",
  "www.paystage.xyz": "paystage",
  "mint402.xyz": "mint402",
  "www.mint402.xyz": "mint402",
};

/** The nav a host opted into, or null when it serves no shared header. */
export function siteNavForHost(host: string): SiteProperty | null {
  const name = host.toLowerCase().split(":")[0];
  return SITE_NAV_OPT_IN[name] ?? null;
}

/** The brand's own external link — the only cross-host nav link a property may attest to. */
export interface AttestedLink {
  /** Absolute href, as rendered. */
  href: string;
  /** The anchor text, which is what makes the attribution readable. */
  label: string;
  /** The `data-attribution` marker the anchor must carry. */
  marker: string;
}

export const ATTESTED_CROSS_HOST_LINKS: Readonly<Record<SiteProperty, readonly AttestedLink[]>> = {
  paystage: [],
  mint402: [{ href: "https://paystage.xyz/", label: "PayStage", marker: "paystage" }],
};
