import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * #1513 / R388 — the market page says x402's equity surface is data, not the asset.
 *
 * The guard is two-directional:
 *
 *   1. the committed scan carries the dated population (342 manifests, 2026-12-16), zero fractional-share
 *      sellers and six named matches, each with routes;
 *   2. the rendered /lab equity section prints those facts, names the six hosts and routes, states
 *      "x402 is early" and carries the keyword-scan caveat rather than reading as a verdict.
 *
 * A later edit that drops the date, turns six matches into "the market is equities", or removes a host
 * fails here.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: async () => ({ ok: true, rows: [] }),
}));

import LabPage from "@/app/lab/page";
import SCAN from "@/lib/x402-equity-scan.json";

type EquityMatch = {
  host: string;
  kind: string;
  routes: string[];
  note: string;
  equityProduct: boolean;
};

type EquityScan = {
  date: string;
  source: string;
  manifestsScanned: number;
  matchedHosts: number;
  fractionalShareSellers: number;
  keywords: string[];
  matches: EquityMatch[];
  caveat: string;
};

const scan = SCAN as EquityScan;

function attribute(html: string, name: string): string | null {
  const match = new RegExp(`${name}="([^"]*)"`).exec(html);
  return match?.[1] ?? null;
}

function equitySection(html: string): string {
  const marker = html.indexOf("data-equity-surface");
  expect(marker).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<section", marker);
  const end = html.indexOf("</section>", marker);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(marker);
  return html.slice(start, end);
}

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/\s+/g, " ")
    .trim();
}

describe("the committed equity scan is the R388 population", () => {
  it("records 342 manifests scanned on 2026-12-16, zero fractional-share sellers and six matches", () => {
    expect(scan.date).toBe("2026-12-16");
    expect(scan.manifestsScanned).toBe(342);
    expect(scan.fractionalShareSellers).toBe(0);
    expect(scan.matchedHosts).toBe(6);
    expect(scan.matches).toHaveLength(scan.matchedHosts);
    expect(new Set(scan.matches.map((match) => match.host)).size).toBe(6);
  });

  it("names every match with at least one route or matched path, and keeps the false positive labelled", () => {
    for (const match of scan.matches) {
      expect(match.host.trim().length, JSON.stringify(match)).toBeGreaterThan(0);
      expect(match.kind.trim().length, match.host).toBeGreaterThan(0);
      expect(match.note.trim().length, match.host).toBeGreaterThan(0);
      expect(match.routes.length, match.host).toBeGreaterThan(0);
    }
    expect(scan.matches.filter((match) => match.equityProduct)).toHaveLength(5);
    expect(scan.matches.filter((match) => !match.equityProduct).map((match) => match.host)).toEqual([
      "detect.halowerk.com",
    ]);
    expect(scan.caveat).toMatch(/keyword scan/i);
    expect(scan.caveat).toMatch(/no on-chain policy read/i);
  });
});

describe("the rendered market page states the equity surface is data, not the asset", () => {
  it("renders the scanned population, the date and the data-not-asset sentence", async () => {
    const markup = renderToStaticMarkup(await LabPage());
    const section = equitySection(markup);
    const text = textOf(section);

    expect(attribute(section, "data-equity-date")).toBe(scan.date);
    expect(attribute(section, "data-equity-manifests")).toBe(String(scan.manifestsScanned));
    expect(attribute(section, "data-equity-matched")).toBe(String(scan.matchedHosts));
    expect(attribute(section, "data-equity-fractional")).toBe(String(scan.fractionalShareSellers));

    expect(text).toContain("342 discovery manifests");
    expect(text).toContain(scan.date);
    expect(text).toContain("0 endpoints selling a fractional share");
    expect(text).toContain("data, not the asset");
    expect(text).toContain("x402 is early");
    expect(text).toContain("not a verdict");
    expect(text).toMatch(/keyword scan/i);
    expect(text).toContain(scan.caveat);
  });

  it("names all six hosts and their routes in the rendered section", async () => {
    const markup = renderToStaticMarkup(await LabPage());
    const section = equitySection(markup);
    const text = textOf(section);
    for (const match of scan.matches) {
      expect(section).toContain(`data-equity-host="${match.host}"`);
      expect(text).toContain(match.host);
      expect(text).toContain(match.kind);
      expect(text).toContain(match.note);
      for (const route of match.routes) expect(text).toContain(route);
    }
  });

  it("does not turn the dated snapshot into a mature-market verdict", async () => {
    const markup = renderToStaticMarkup(await LabPage());
    const section = equitySection(markup);
    const text = textOf(section);
    expect(text).not.toMatch(/\bthe market is\b/i);
    expect(text).not.toMatch(/\bno market\b/i);
    expect(text).not.toMatch(/\bnever (?:will|can)\b/i);
  });
});
