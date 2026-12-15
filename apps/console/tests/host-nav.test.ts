import { describe, expect, it } from "vitest";

import {
  ATTESTED_CROSS_HOST_LINKS,
  HOSTS,
  SITE_NAV_OPT_IN,
  siteNavForHost,
} from "@/lib/host-map";
import {
  extractNavLinks,
  extractSharedHeaderLinks,
  findCrossHostLinks,
  findCrossHostNavLinks,
  hasSharedHeader,
} from "@/lib/nav-host-check";
import { SITE_NAV } from "@/lib/site-nav";

/**
 * #1259: the shared header must not carry one property's marketing nav onto another property's host.
 *
 * The guard's live half fetches every host. These tests pin the other half — the filter can fail, the
 * opt-in is explicit, and the mint402 config is four same-host destinations plus one attested attribution.
 */

/** The mint402 header as it rendered before the fix: paystage.xyz links rewritten into the funnel host. */
const OLD_MINT_HTML = `<header class="site-header" data-scrolled="false">
  <div class="site-header-inner">
    <a class="site-brand" href="/">mint402</a>
    <nav class="site-nav" aria-label="Primary">
      <a href="https://paystage.xyz/#how">How it works</a>
      <a href="https://paystage.xyz/#why">Why now</a>
      <a href="https://paystage.xyz/#agents">For agents</a>
      <a href="https://paystage.xyz/lists">Lists</a>
      <a href="https://paystage.xyz/glossary">Glossary</a>
      <a href="https://paystage.xyz/console">Console</a>
      <a href="https://paystage.xyz/developers">Developers</a>
      <a href="https://paystage.xyz/verify">Verify</a>
    </nav>
  </div>
</header>`;

/** The row's own snapshot, before `/developers` was in the primary nav: seven cross-host links. */
const OLD_MINT_ROW_HTML = `<header class="site-header"><nav class="site-nav">
  <a href="https://paystage.xyz/#how">How it works</a>
  <a href="https://paystage.xyz/#why">Why now</a>
  <a href="https://paystage.xyz/#agents">For agents</a>
  <a href="https://paystage.xyz/lists">Lists</a>
  <a href="https://paystage.xyz/glossary">Glossary</a>
  <a href="https://paystage.xyz/console">Console</a>
  <a href="https://paystage.xyz/verify">Verify</a>
</nav></header>`;

/** Render the configured mint402 nav the way the component does: relative links plus the attribution anchor. */
function mintHeader(withAttribution = true, marker = "paystage"): string {
  const links = SITE_NAV.mint402.links
    .map((link) => `<a href="${link.href}">${link.label}</a>`)
    .join("");
  const attribution = withAttribution
    ? `<a class="site-attribution" data-attribution="${marker}" href="${SITE_NAV.mint402.attribution?.href}">${SITE_NAV.mint402.attribution?.label}</a>`
    : "";
  return `<header class="site-header"><div class="site-header-inner"><a class="site-brand" href="/">mint402</a><nav class="site-nav">${links}</nav><div class="site-actions">${attribution}</div></div></header>`;
}

describe("the cross-host link filter can fail", () => {
  it("flags the row's seven paystage.xyz nav links on mint402.xyz", () => {
    const offenders = findCrossHostNavLinks(OLD_MINT_ROW_HTML, "mint402.xyz");
    expect(offenders).toHaveLength(7);
    expect(offenders.every((link) => link.host === "paystage.xyz")).toBe(true);
  });

  it("flags all eight links today's code renders (the row predates /developers)", () => {
    const offenders = findCrossHostNavLinks(OLD_MINT_HTML, "mint402.xyz");
    expect(offenders).toHaveLength(8);
    expect(offenders.map((link) => link.href)).toContain("https://paystage.xyz/developers");
  });

  it("passes the fixed mint402 header, and fails if the attribution loses its marker or label", () => {
    expect(findCrossHostNavLinks(mintHeader(), "mint402.xyz", ATTESTED_CROSS_HOST_LINKS.mint402)).toEqual([]);
    expect(findCrossHostNavLinks(mintHeader(true, "wrong"), "mint402.xyz", ATTESTED_CROSS_HOST_LINKS.mint402)).toHaveLength(1);
    const unlabelled = mintHeader().replace(">PayStage</a>", ">Paystage</a>");
    expect(findCrossHostNavLinks(unlabelled, "mint402.xyz", ATTESTED_CROSS_HOST_LINKS.mint402)).toHaveLength(1);
  });

  it("reads only header/nav landmarks, not body copy", () => {
    const html = `<header><nav class="site-nav"><a href="/operators">Minted list</a></nav></header>
      <main><p>Read <a href="https://example.com/x">a source</a>.</p></main>`;
    expect(findCrossHostNavLinks(html, "mint402.xyz")).toEqual([]);
    expect(extractNavLinks(html)).toHaveLength(1);
  });

  it("checks the shared site header, not a property's own header or footer", () => {
    const board = `<header class="bs-header"><nav class="bs-nav"><a href="https://paystage.xyz/">PayStage</a></nav></header>`;
    const shared = mintHeader();
    expect(hasSharedHeader(board)).toBe(false);
    expect(hasSharedHeader(shared)).toBe(true);
    expect(extractSharedHeaderLinks(board)).toEqual([]);
    expect(findCrossHostLinks(extractSharedHeaderLinks(shared), "mint402.xyz", ATTESTED_CROSS_HOST_LINKS.mint402)).toEqual([]);
    expect(findCrossHostLinks(extractSharedHeaderLinks(OLD_MINT_HTML), "mint402.xyz")).toHaveLength(8);
  });
});

describe("one shared header, explicitly opted in", () => {
  it("only paystage and mint402 opt in; every other host in the middleware map gets no shared nav", () => {
    for (const host of HOSTS) {
      const property = siteNavForHost(host);
      if (property !== null) expect(["paystage", "mint402"]).toContain(property);
    }
    for (const host of ["402board.com", "www.402board.com", "402board.xyz", "the402pump.fun", "sift402.com", "admin.paystage.xyz"]) {
      expect(siteNavForHost(host), host).toBeNull();
      expect(SITE_NAV_OPT_IN[host], host).toBeUndefined();
    }
    // A host the map has never seen cannot inherit a nav by omission either.
    expect(siteNavForHost("a-third-property.example")).toBeNull();
  });

  it("mint402's nav is exactly four own-host surfaces plus the PayStage attribution", () => {
    const config = SITE_NAV.mint402;
    expect(config.links.map((link) => link.href)).toEqual(["/#how", "/#cost", "/operators", "/console"]);
    expect(config.links.map((link) => link.label)).toEqual(["How to mint", "What it costs", "Minted list", "Console"]);
    expect(config.attribution).toEqual({ href: "https://paystage.xyz/", label: "PayStage", marker: "paystage" });
    expect(ATTESTED_CROSS_HOST_LINKS.paystage).toEqual([]);
    expect(ATTESTED_CROSS_HOST_LINKS.mint402).toEqual([{ href: "https://paystage.xyz/", label: "PayStage", marker: "paystage" }]);
  });

  it("PayStage keeps its eight marketing destinations and the Chinese routes", () => {
    expect(SITE_NAV.paystage.links.map((link) => link.href)).toEqual([
      "/#how",
      "/#why",
      "/#agents",
      "/lists",
      "/glossary",
      "/console",
      "/developers",
      "/verify",
    ]);
    expect(SITE_NAV.paystage.homeZh).toBe("/zh");
    expect(SITE_NAV.paystage.links.slice(0, 3).map((link) => link.hrefZh)).toEqual(["/zh#how", "/zh#why", "/zh#agents"]);
    expect(SITE_NAV.paystage.attribution).toBeUndefined();
  });
});
