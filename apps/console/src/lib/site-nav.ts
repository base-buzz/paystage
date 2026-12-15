/**
 * The shared site header's per-property configuration.
 *
 * One component renders the header; the property selects a brand and a link list. The link lists are the
 * product surfaces, not the marketing site's inventory: mint402 has four destinations that belong to mint402,
 * and one explicit PayStage attribution link (`ATTESTED_CROSS_HOST_LINKS` in `host-map.ts`) for the maker.
 */
import type { SiteProperty } from "./host-map";

export interface SiteNavLink {
  href: string;
  label: string;
  labelZh: string;
  /** A Chinese-locale route for a link whose English target lives on the English home. */
  hrefZh?: string;
}

export interface SiteNavConfig {
  brand: string;
  home: string;
  homeZh?: string;
  links: readonly SiteNavLink[];
  /** Rendered as an explicit attribution anchor; the only allowed cross-host link. */
  attribution?: { href: string; label: string; marker: string };
}

export const SITE_NAV: Readonly<Record<SiteProperty, SiteNavConfig>> = {
  paystage: {
    brand: "PayStage",
    home: "/",
    homeZh: "/zh",
    links: [
      { href: "/#how", label: "How it works", labelZh: "工作原理", hrefZh: "/zh#how" },
      { href: "/#why", label: "Why now", labelZh: "为什么现在", hrefZh: "/zh#why" },
      { href: "/#agents", label: "For agents", labelZh: "面向智能体", hrefZh: "/zh#agents" },
      { href: "/lists", label: "Lists", labelZh: "名单" },
      { href: "/glossary", label: "Glossary", labelZh: "术语表" },
      { href: "/console", label: "Console", labelZh: "控制台" },
      { href: "/developers", label: "Developers", labelZh: "开发者" },
      { href: "/verify", label: "Verify", labelZh: "验证" },
    ],
  },
  mint402: {
    brand: "mint402",
    home: "/",
    links: [
      { href: "/#how", label: "How to mint", labelZh: "如何铸造" },
      { href: "/#cost", label: "What it costs", labelZh: "费用" },
      { href: "/operators", label: "Minted list", labelZh: "已铸造名单" },
      { href: "/console", label: "Console", labelZh: "控制台" },
    ],
    attribution: { href: "https://paystage.xyz/", label: "PayStage", marker: "paystage" },
  },
};
