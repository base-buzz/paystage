import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import Page from "@/app/listing-health/page";
import {
  LISTING_HEALTH,
  LISTING_STATUSES,
  inventoryKeys,
  statusCounts,
  statusText,
  validateListingHealth,
  type ListingHealth,
  type ListingHealthRow,
} from "@/lib/listing-health";

/**
 * #982 — `/listing-health`.
 *
 * The page's only claim is that each row's status and date are the committed audit's, not typed into
 * JSX and not inferred from silence. The test attacks that claim from four directions:
 *
 *  1. **the audit artefact** — the two audited verdicts are read back out of
 *     `docs/state/listing-audit-2026-12-10.md` and must match the rows; a flipped status is red.
 *  2. **the honest default** — a surface no committed read has touched is `not read — <why>`; marking
 *     one `absent` is red because its evidence quotes no 404 or sitemap result.
 *  3. **the surface list** — every inventory key has a row, and an extra row is allowed only when it
 *     says why the inventory is missing it (mcp.directory).
 *  4. **the rendering** — the page prints the four columns, both sides of the mcp.so args mismatch and
 *     the mcp.directory sitemap evidence, and never prints a bare `not read`.
 */

const ROOT = join(import.meta.dirname, "../../..");
const AUDIT = join(ROOT, "docs/state/listing-audit-2026-12-10.md");
const LIVE_INVENTORY = process.env.PAYSTAGE_DISTRIBUTION ?? "/work/ops/docs/state/distribution.json";

const audit = readFileSync(AUDIT, "utf8");
const html = renderToStaticMarkup(createElement(Page));
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&ldquo;|&rdquo;/g, '"')
  .replace(/&lsquo;|&rsquo;/g, "'")
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&ndash;|&#x2013;/g, "–")
  .replace(/&minus;|&#x2212;/g, "−")
  .replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/\s+/g, " ")
  .trim();

const clone = (): ListingHealth => structuredClone(LISTING_HEALTH);
const row = (doc: ListingHealth, surface: string): ListingHealthRow => {
  const found = doc.surfaces.find((entry) => entry.surface === surface);
  if (!found) throw new Error(`fixture has no surface ${surface}`);
  return found;
};

describe("listing health — the committed artefact", () => {
  it("passes its own validator, so the page renders", () => {
    expect(validateListingHealth()).toEqual([]);
    expect(html).not.toContain("This record is invalid");
    expect(html).toContain("<table>");
  });

  it("gives every surface one of the four statuses and a real date from the audit", () => {
    expect(LISTING_HEALTH.surfaces.length).toBe(inventoryKeys().length + 1);
    for (const entry of LISTING_HEALTH.surfaces) {
      expect(LISTING_STATUSES).toContain(entry.status);
      expect(Object.hasOwn(entry, "lastVerified")).toBe(true);
      expect(entry.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isFinite(Date.parse(`${entry.lastVerified}T00:00:00Z`))).toBe(true);
      // The date must be quoted by the audit itself, not computed when the page was built.
      expect(audit).toContain(entry.lastVerified);
      expect(entry.lastVerified <= LISTING_HEALTH.audit.readOn).toBe(true);
      expect(entry.evidence.trim()).not.toBe("");
    }
  });

  it("agrees with the verdict summary in the audit markdown", () => {
    const summary = audit.split("### Verdict summary")[1] ?? "";
    expect(summary).toMatch(/mcp\.so: .*mismatch \(args\)/);
    expect(summary).toMatch(/mcp\.directory: no listing/);
    expect(row(LISTING_HEALTH, "mcp.so").status).toBe("mismatch");
    expect(row(LISTING_HEALTH, "mcp.directory").status).toBe("absent");

    // The quoted sides of the args mismatch are in the row, not paraphrased in the page only.
    expect(row(LISTING_HEALTH, "mcp.so").evidence).toContain('["-y", "@paystage/mcp"]');
    expect(row(LISTING_HEALTH, "mcp.so").evidence).toContain('["-y", "-p", "@paystage/mcp", "paystage-mcp"]');

    // The absence is evidenced by the 404 and the sitemap, never by "the search did not show it".
    expect(row(LISTING_HEALTH, "mcp.directory").evidence).toContain("404");
    expect(row(LISTING_HEALTH, "mcp.directory").evidence).toContain("13,327");
    expect(row(LISTING_HEALTH, "mcp.directory").evidence).toContain("0 containing");
  });

  it("renders not read — <why> for every unread surface, never a bare status or absent", () => {
    for (const entry of LISTING_HEALTH.surfaces.filter((surface) => surface.status === "not read")) {
      expect(statusText(entry)).toMatch(/^not read — .+/);
      expect(statusText(entry)).not.toBe("absent");
      expect(entry.read).toBe(false);
      expect(text).toContain(`not read — ${entry.notReadReason}`);
    }
  });

  it("names the distribution gap and quotes its keys instead of quietly adding a row", () => {
    expect(inventoryKeys()).not.toContain("mcp.directory");
    const extra = LISTING_HEALTH.surfaces.filter((entry) => !entry.inInventory);
    expect(extra.map((entry) => entry.surface)).toEqual(["mcp.directory"]);
    expect(extra[0].whyNotInInventory).toMatch(/inventory/i);
    expect(text).toContain("The distribution inventory has no mcp.directory surface");
    for (const key of inventoryKeys()) expect(text).toContain(key);
  });

  it("renders the four columns and both sides of the mcp.so args mismatch", () => {
    for (const heading of ["Surface", "Status", "Last verified", "Evidence"]) {
      expect(text).toContain(heading);
    }
    expect(text).toContain('["-y", "@paystage/mcp"]');
    expect(text).toContain('["-y", "-p", "@paystage/mcp", "paystage-mcp"]');
    expect(text).toContain("13,327");
    expect(text).toContain("0 containing");
    expect((html.match(/<tr>/g) ?? []).length).toBe(LISTING_HEALTH.surfaces.length + 1);
    expect(statusCounts(LISTING_HEALTH.surfaces)).toEqual({
      listed: 0,
      mismatch: 1,
      absent: 1,
      "not read": LISTING_HEALTH.surfaces.length - 2,
    });
  });

  it("keeps the committed inventory snapshot equal to the live inventory when it is readable", () => {
    // CI has no /work/ops; when the inventory is present, drift between it and the committed snapshot
    // is exactly the "surface list diverged" failure this test exists for.
    if (!existsSync(LIVE_INVENTORY)) return;
    const live = JSON.parse(readFileSync(LIVE_INVENTORY, "utf8")) as { surfaces?: { name?: string }[] };
    expect((live.surfaces ?? []).map((surface) => surface.name)).toEqual(inventoryKeys());
  });
});

describe("listing health — the page goes red on the defects it claims to catch", () => {
  it("fails when a surface has no status", () => {
    const doc = clone();
    delete (row(doc, "Glama") as unknown as Record<string, unknown>).status;
    expect(validateListingHealth(doc).map((issue) => issue.code)).toContain("missing-status");
  });

  it("fails when a surface has no verified date", () => {
    const doc = clone();
    delete (row(doc, "Glama") as unknown as Record<string, unknown>).lastVerified;
    expect(validateListingHealth(doc).map((issue) => issue.code)).toContain("missing-verified-date");
  });

  it("fails when a status contradicts the audit artefact", () => {
    const doc = clone();
    const mcpSo = row(doc, "mcp.so");
    mcpSo.status = "listed";
    mcpSo.read = true;
    expect(validateListingHealth(doc).map((issue) => issue.code)).toContain("status-contradicts-audit");
  });

  it("fails when an unread surface is marked absent — the negative proof", () => {
    const doc = clone();
    const glama = row(doc, "Glama");
    glama.status = "absent";
    glama.read = true;
    const issues = validateListingHealth(doc);
    expect(issues.map((issue) => issue.code)).toContain("absent-without-evidence");
    // The honest rendering is unchanged: the page never shows `absent` for a row whose evidence is
    // just "no committed read".
    expect(issues.find((issue) => issue.surface === "Glama")?.message).toMatch(/no 404, sitemap result or equivalent/i);
  });

  it("fails when the surface list diverges from the inventory without an explanation", () => {
    const added = clone();
    added.surfaces.push({
      surface: "some-new-directory",
      url: "https://example.test/paystage",
      status: "not read",
      lastVerified: added.audit.readOn,
      read: false,
      inInventory: false,
      evidence: "not read",
      notReadReason: "no committed read",
    });
    expect(validateListingHealth(added).map((issue) => issue.code)).toContain("unexplained-extra-surface");

    const removed = clone();
    removed.surfaces = removed.surfaces.filter((entry) => entry.surface !== "Glama");
    expect(validateListingHealth(removed).map((issue) => issue.code)).toContain("inventory-row-missing");

    const phantom = clone();
    row(phantom, "mcp.directory").inInventory = true;
    expect(validateListingHealth(phantom).map((issue) => issue.code)).toContain("phantom-inventory-row");
  });
});
