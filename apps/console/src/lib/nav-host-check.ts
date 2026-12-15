/**
 * The host-nav guard's pure half: read the rendered HTML's header/nav anchors, resolve every href against
 * the host that rendered the page, and return the links that leave that host without an explicit attestation.
 *
 * Kept free of Next and of a DOM dependency so both the live guard script and the failing-fixture unit test
 * exercise the same function. A regex over `<header>` and `<nav>` is enough for our own rendered markup; it
 * is not a general HTML parser and does not pretend to be one.
 */
import type { AttestedLink } from "./host-map";

export interface RenderedNavLink {
  href: string;
  /** Visible anchor text with tags and surrounding whitespace removed. */
  text: string;
  /** `data-attribution` value, when the anchor carries one. */
  marker: string | null;
  /** Whether the anchor was found inside a `<header>` or a `<nav>`. */
  where: "header" | "nav";
}

export interface CrossHostNavLink extends RenderedNavLink {
  /** The host the href leaves for. */
  host: string;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decode(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] === "#") {
      const code = entity[1]?.toLowerCase() === "x" ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

function textOf(html: string): string {
  return decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function attr(attrs: string, name: string): string | null {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  if (!match) return null;
  return decode(match[2] ?? match[3] ?? match[4] ?? "");
}

function anchorsIn(block: string, where: "header" | "nav"): RenderedNavLink[] {
  const links: RenderedNavLink[] = [];
  for (const match of block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attr(match[1], "href");
    if (!href) continue;
    links.push({
      href,
      text: textOf(match[2]),
      marker: attr(match[1], "data-attribution"),
      where,
    });
  }
  return links;
}

/**
 * All anchors inside a rendered `<header>` or `<nav>` block, deduplicated while preserving order.
 *
 * A nav nested inside a header is seen once: the header scan gets it, and the nav scan is skipped when its
 * href and text are the same. The card/body content outside these landmarks is not a nav link and is not read.
 */
export function extractNavLinks(html: string): RenderedNavLink[] {
  const seen = new Set<string>();
  const links: RenderedNavLink[] = [];
  const blocks: { where: "header" | "nav"; body: string }[] = [];
  for (const match of html.matchAll(/<header\b[^>]*>([\s\S]*?)<\/header>/gi)) {
    blocks.push({ where: "header", body: match[1] });
  }
  for (const match of html.matchAll(/<nav\b[^>]*>([\s\S]*?)<\/nav>/gi)) {
    blocks.push({ where: "nav", body: match[1] });
  }
  for (const block of blocks) {
    for (const link of anchorsIn(block.body, block.where)) {
      const key = `${link.href}\u0000${link.text}\u0000${link.marker ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push(link);
    }
  }
  return links;
}

/**
 * Anchors in the **shared** site header only (`<header class="site-header">`).
 *
 * The guard is about the shared header the root layout renders after an explicit nav opt-in. A property's
 * own header (402board's, the402pump's) and a footer's social links are that property's own choices; scoping
 * here is what keeps the check from demanding that PayStage's footer stop linking its GitHub or npm page.
 */
export function extractSharedHeaderLinks(html: string): RenderedNavLink[] {
  const links: RenderedNavLink[] = [];
  for (const match of html.matchAll(/<header\b([^>]*)>([\s\S]*?)<\/header>/gi)) {
    if (!/\bclass\s*=\s*("([^"]*\bsite-header\b[^"]*)"|'([^']*\bsite-header\b[^']*)'|\([^)]*\bsite-header\b[^)]*\))/i.test(match[1])) continue;
    links.push(...anchorsIn(match[2], "header"));
  }
  return links;
}

/** Whether the page rendered the shared site header at all. */
export function hasSharedHeader(html: string): boolean {
  return extractSharedHeaderLinks(html).length > 0 || /<header\b[^>]*\bclass\s*=\s*("[^"]*\bsite-header\b[^"]*"|'[^']*\bsite-header\b[^']*')/i.test(html);
}

/**
 * Cross-host links in any rendered header/nav, minus the attested attribution.
 *
 * `host` is the host that rendered the page. A relative href is resolved against it, so a normal internal
 * nav passes; an absolute link to the marketing site does not, unless the anchor is the attested brand link
 * (same href host and path, same label, and carrying its marker).
 */
export function findCrossHostNavLinks(
  html: string,
  host: string,
  attested: readonly AttestedLink[] = [],
): CrossHostNavLink[] {
  return findCrossHostLinks(extractNavLinks(html), host, attested);
}

/** The same filter over an already-extracted link list (the guard passes the shared header's links). */
export function findCrossHostLinks(
  links: readonly RenderedNavLink[],
  host: string,
  attested: readonly AttestedLink[] = [],
): CrossHostNavLink[] {
  const expected = host.split(":")[0].toLowerCase();
  const offenders: CrossHostNavLink[] = [];
  for (const link of links) {
    const href = link.href.trim();
    if (!href || href.startsWith("#")) continue;
    if (/^(mailto|tel|javascript|data):/i.test(href)) continue;
    let url: URL;
    try {
      url = new URL(href, `https://${expected}/`);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (url.hostname.toLowerCase() === expected) continue;

    const allowed = attested.some((entry) => {
      let target: URL;
      try {
        target = new URL(entry.href);
      } catch {
        return false;
      }
      return (
        target.hostname.toLowerCase() === url.hostname.toLowerCase() &&
        target.pathname === url.pathname &&
        link.text === entry.label &&
        link.marker === entry.marker
      );
    });
    if (!allowed) offenders.push({ ...link, host: url.hostname.toLowerCase() });
  }
  return offenders;
}
