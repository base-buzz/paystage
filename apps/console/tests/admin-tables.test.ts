import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { matchesAttributionFilters, type AttributionRow } from "@/components/AttributionTable";
import { matchesBacklogFilters, type BacklogRow } from "@/components/backlog-table";
import { matchesPricedHostFilters } from "@/components/PricedHostsTable";
import { matchesProspectsFilters, type ProspectFilters } from "@/components/admin/ProspectsTable";
import { matchesWalletCohortFilters } from "@/components/WalletCohortTable";
import type { PricedHostRow } from "@/lib/priced-hosts";
import type { RepeatSellerRow } from "@/lib/market-repeat-payers";

/**
 * The admin-table standard, checked rather than described (`docs/plan/admin-table-guide.md` §4).
 *
 * This is a filesystem scan and pure-predicate test: no browser, no render harness. The five rules
 * the operator asked for are:
 *
 *  1. a component emits only the allowlisted `admin-table*` classes (the legacy `board-table`,
 *     `refusals-table`, `mesh-table` and `backlog-table` names are grandfathered only on the public
 *     board/refusal/mesh surfaces owned elsewhere, and the list is explicit so a new one fails);
 *  2. every `(admin)` page that renders a table has `admin-title` and `admin-lead`;
 *  3. no converted component contains `pageSize=`, `IntersectionObserver` or `sentinel`;
 *  4. every filter control has an `aria-label` naming its field;
 *  5. for each converted table, a pure predicate excludes a row that should be excluded and keeps
 *     it when the filter is empty — "a filter actually filters", by test and not by eye.
 */

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = path.resolve(HERE, "..");
const SRC = path.join(ROOT, "src");

const CONVERTED = [
  "src/components/admin/AdminTable.tsx",
  "src/components/admin/ProspectsTable.tsx",
  "src/components/admin/SellersTable.tsx",
  "src/components/admin/CostsTable.tsx",
  "src/components/backlog-table.tsx",
  "src/components/AttributionTable.tsx",
  "src/components/PricedHostsTable.tsx",
  "src/components/WalletCohortTable.tsx",
];

/**
 * Public surfaces (board, refusals, mesh) that still emit their own table class. They are other
 * lanes' pages and are deliberately not converted here; this list is the whole licence, so a new
 * `board-table` in a new file fails the scan below.
 */
const LEGACY_EMITTERS = new Set([
  "src/components/board-site/SellerCountCatalogue.tsx",
  "src/components/board-site/MarketSections.tsx",
  "src/components/board-site/MarketRankings.tsx",
  "src/components/board-site/BoardSections.tsx",
  "src/components/RefusalsView.tsx",
  "src/components/soak/MeshPanel.tsx",
  "src/components/FacilitatorSettlingPanel.tsx",
  "src/components/manifest-table.tsx",
  "src/app/board/page.tsx",
  "src/app/board-site/seller/[address]/page.tsx",
]);

const LEGACY_TABLE_CLASS = /\b(?:board-table|refusals-table|mesh-table|backlog-table)(?:-wrap)?\b/;
const ADMIN_TABLE_CLASS = /\badmin-table(?:-wrap)?\b/g;
const ALLOWED_ADMIN_CLASS = /^admin-table(?:-wrap)?$/;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

function relative(file: string): string {
  return path.relative(ROOT, file).split(path.sep).join("/");
}

function source(rel: string): string {
  return readFileSync(path.join(ROOT, rel), "utf8");
}

function classNames(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
    const value = match[1] ?? match[2] ?? "";
    found.push(...value.split(/\s+/).filter(Boolean));
  }
  return found;
}

const FILES = walk(SRC).map(relative);

describe("the table classes have one allowlist", () => {
  it("emits only admin-table* from the converted components", () => {
    for (const rel of CONVERTED) {
      const text = source(rel);
      expect(LEGACY_TABLE_CLASS.test(text), `${rel} must not emit a legacy table class`).toBe(false);
      for (const className of classNames(text)) {
        if (className.startsWith("admin-table")) {
          expect(className, `${rel} has an unknown admin-table class`).toMatch(ALLOWED_ADMIN_CLASS);
        }
      }
    }
  });

  it("does not let a legacy table class spread to a new file", () => {
    const offenders = FILES.filter((rel) => {
      if (LEGACY_EMITTERS.has(rel) || CONVERTED.includes(rel)) return false;
      return classNames(source(rel)).some((className) => LEGACY_TABLE_CLASS.test(className));
    });
    expect(offenders).toEqual([]);
  });

  it("keeps the legacy emitters list honest — every entry still exists", () => {
    for (const rel of LEGACY_EMITTERS) expect(FILES).toContain(rel);
  });
});

describe("every admin page with a table opens with the same frame", () => {
  const ADMIN_PAGES = FILES.filter(
    (rel) => rel.startsWith("src/app/(admin)/") && rel.endsWith("page.tsx"),
  ).filter((rel) => {
    const text = source(rel);
    return (
      /<table\b/.test(text) ||
      /<Table\b/.test(text) ||
      /<(?:ProspectsTable|SellersTable|CostsTable|AdminTable)\b/.test(text)
    );
  });

  it("finds the admin table pages it expects", () => {
    expect(ADMIN_PAGES).toEqual(
      expect.arrayContaining([
        "src/app/(admin)/prospects/page.tsx",
        "src/app/(admin)/sellers/page.tsx",
        "src/app/(admin)/costs/page.tsx",
      ]),
    );
  });

  it("gives each one admin-title and admin-lead", () => {
    for (const rel of ADMIN_PAGES) {
      const text = source(rel);
      expect(text, `${rel} needs admin-title`).toContain("admin-title");
      expect(text, `${rel} needs admin-lead`).toContain("admin-lead");
    }
  });
});

describe("the banned table patterns are gone from converted components", () => {
  it("has no pageSize=, IntersectionObserver or sentinel", () => {
    for (const rel of CONVERTED) {
      const text = source(rel);
      expect(text, `${rel} uses pageSize=`).not.toMatch(/pageSize=/);
      expect(text, `${rel} uses IntersectionObserver`).not.toContain("IntersectionObserver");
      expect(text, `${rel} uses a sentinel`).not.toContain("sentinel");
    }
  });
});

describe("every filter control names its field", () => {
  const CONTROL = /<(?:input|select|Input|Select)\b[^>]*>/g;

  it("puts an aria-label on every input and select in a converted table", () => {
    for (const rel of CONVERTED) {
      // JSX arrows contain `>`, which would end a naive tag match; keep the tag whole for the check.
      const text = source(rel).replace(/=>/g, "ARROW");
      for (const match of text.matchAll(CONTROL)) {
        const tag = match[0];
        // A hidden field is not a control a reader operates.
        if (/type="hidden"/.test(tag)) continue;
        expect(tag, `${rel} has a control without aria-label:\n${tag}`).toMatch(/aria-label=/);
      }
    }
  });
});

describe("a filter actually filters — the pure predicate of every converted table", () => {
  const prospectRow = {
    host: "example.test",
    name: "Example",
    category: "health",
    dataset: "catalogue",
    ease: "E",
    domain_payers_7d: 40,
    hits_are_proxy: true,
    verdict: "approach",
    region: "US-CA",
    region_basis: "publisher",
    country: "US",
    jurisdiction_level: "state",
    monetise_class: "subscription",
    access_route: "html",
    http_status: 200,
    canonical_publisher: true,
  };
  const emptyProspectFilters: ProspectFilters = {
    q: "",
    categories: [],
    verdicts: [],
    eases: [],
    minPayers: 0,
  };

  it("prospects: an empty filter keeps the row, a set filter excludes it", () => {
    expect(matchesProspectsFilters(prospectRow, emptyProspectFilters)).toBe(true);
    expect(matchesProspectsFilters(prospectRow, { ...emptyProspectFilters, categories: ["finance"] })).toBe(false);
    expect(matchesProspectsFilters(prospectRow, { ...emptyProspectFilters, verdicts: ["reject"] })).toBe(false);
    expect(matchesProspectsFilters(prospectRow, { ...emptyProspectFilters, eases: ["H"] })).toBe(false);
    expect(matchesProspectsFilters(prospectRow, { ...emptyProspectFilters, minPayers: 100 })).toBe(false);
    expect(matchesProspectsFilters(prospectRow, { ...emptyProspectFilters, q: "no-such-source" })).toBe(false);
  });

  const backlogRow: BacklogRow = {
    n: 7,
    title: "a title",
    done: false,
    size: "S",
    gate: "needs a key",
    summary: null,
    closedAt: null,
    priority: null,
  };

  it("backlog: an empty filter keeps the row, a set filter excludes it", () => {
    expect(matchesBacklogFilters(backlogRow, { state: "all" })).toBe(true);
    expect(matchesBacklogFilters(backlogRow, { state: "done" })).toBe(false);
    expect(matchesBacklogFilters(backlogRow, { gatedOnly: false })).toBe(true);
    expect(matchesBacklogFilters({ ...backlogRow, gate: null }, { gatedOnly: true })).toBe(false);
    expect(matchesBacklogFilters(backlogRow, { q: "no-such-title" })).toBe(false);
  });

  const attributionRow: AttributionRow = { payee: "0xabc123", count: 3, usdc: 0.25, last: "2026-12-01T00:00:00Z" };

  it("attribution: an empty filter keeps the row, a set filter excludes it", () => {
    expect(matchesAttributionFilters(attributionRow, { q: "" })).toBe(true);
    expect(matchesAttributionFilters(attributionRow, { q: "0xdef" })).toBe(false);
  });

  const pricedRow: PricedHostRow = {
    host: "priced.example",
    priceUsd: 0.01,
    priceText: "$0.01",
    priceDate: "2026-11-30",
    visitState: "confirmed",
    origin: "probe",
    lastStatus: null,
    listedPath: "https://priced.example/paid",
    checkedOn: "2026-11-20",
    neverVisitedReason: null,
  };

  it("priced hosts: an empty filter keeps the row, a set filter excludes it", () => {
    expect(matchesPricedHostFilters(pricedRow, { visit: "all" })).toBe(true);
    expect(matchesPricedHostFilters(pricedRow, { visit: "never-visited" })).toBe(false);
    expect(matchesPricedHostFilters(pricedRow, { q: "other.example" })).toBe(false);
  });

  const cohortRow: RepeatSellerRow = {
    seller: "seller.example",
    hosts: ["seller.example"],
    payoutAddress: "0xabc",
    status: "measured",
    distinctPayers: 3,
    repeatWallets: 2,
    oneOffWallets: 1,
    highRepeatWallets: 1,
    repeatWalletShare: 2 / 3,
    transfers: 5,
    source: {
      artefact: "capture.json",
      captureDate: "2026-12-05",
      windowLabel: "6h",
      windowFromIso: "2026-12-05T04:03:00Z",
      windowToIso: "2026-12-05T10:03:00Z",
      sha256: null,
    },
    missingFields: [],
    reason: null,
  };

  it("wallet cohorts: an empty filter keeps the row, measuredOnly excludes an unmeasured one", () => {
    expect(matchesWalletCohortFilters(cohortRow, {})).toBe(true);
    expect(matchesWalletCohortFilters(cohortRow, { measuredOnly: true })).toBe(true);
    expect(matchesWalletCohortFilters({ ...cohortRow, status: "not measurable", source: null }, { measuredOnly: true })).toBe(false);
  });
});
