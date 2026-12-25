import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The route index reaches `server-only` through the Supabase helper; no test opens a socket.
vi.mock("server-only", () => ({}));
const supabase = vi.hoisted(() => ({ selectRowsStrict: vi.fn(), countRows: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: supabase.selectRowsStrict,
  countRows: supabase.countRows,
}));

import { RouteIndex } from "@/components/board-site/RouteIndex";
import { toPublishedRoute } from "@/lib/route-index";
import {
  SIZE_HINT_NOT_STATED,
  SIZE_HINT_NOTE,
  parseSizeHint,
  sizeHintLabel,
} from "@/lib/route-size-hint";

const ROW = {
  origin: "agent-search.example",
  method: "GET",
  path: "/research",
  price: "0.01",
  asset: null,
  network: null,
  pay_to: "0x1111111111111111111111111111111111111111",
  description: "Search the web — 8 pages per call, up to 100 results",
  sources: ["openapi"],
  snapshot_date: "2026-11-29",
};

describe("#1301 the advertised size hint is parsed from the seller's description", () => {
  it("reads the count and its unit when the seller states a limit", () => {
    expect(parseSizeHint("Search the web — 8 pages per call")).toEqual({ text: "8 pages", number: 8, unit: "page" });
    expect(parseSizeHint("Returns up to 5 pages")).toEqual({ text: "up to 5 pages", number: 5, unit: "page" });
    expect(parseSizeHint("Places up to 100 results")).toEqual({ text: "up to 100 results", number: 100, unit: "result" });
    expect(parseSizeHint("YouTube Shorts — first ~48 items")).toEqual({ text: "first ~48 items", number: 48, unit: "item" });
    expect(parseSizeHint("Returns 1,000 rows")).toEqual({ text: "1,000 rows", number: 1000, unit: "row" });
    expect(parseSizeHint("Max 20 markets")).toEqual({ text: "Max 20 markets", number: 20, unit: "market" });
  });

  it("states no hint when the description carries no count of what it returns", () => {
    expect(parseSizeHint("Curated JSON directory")).toBeNull();
    expect(parseSizeHint("")).toBeNull();
    expect(parseSizeHint(null)).toBeNull();
    expect(parseSizeHint(undefined)).toBeNull();
    expect(parseSizeHint("Current price of 0.01 USDC")).toBeNull();
    expect(parseSizeHint("Returns 200 status codes")).toBeNull();
    expect(parseSizeHint("Built in 2024")).toBeNull();
  });

  it("labels the hint as advertised, never as a measurement", () => {
    const hint = parseSizeHint("Returns up to 100 results")!;
    expect(sizeHintLabel(hint)).toBe("advertised: up to 100 results");
    expect(SIZE_HINT_NOTE).toContain("not a measured payload size");
    expect(SIZE_HINT_NOTE).toContain("seller's description");
    expect(SIZE_HINT_NOT_STATED).toBe("not stated");
  });

  it("toPublishedRoute carries the hint beside the description and null for a route that states none", () => {
    expect(toPublishedRoute(ROW).sizeHint).toEqual({ text: "8 pages", number: 8, unit: "page" });
    expect(toPublishedRoute({ ...ROW, description: "Curated JSON directory" }).sizeHint).toBeNull();
  });
});

describe("#1301 the /routes view prints the admitted size with the advertised label", () => {
  const render = (rows: ReturnType<typeof toPublishedRoute>[]) =>
    renderToStaticMarkup(
      createElement(RouteIndex, {
        filters: { origin: null, path: null, price: null },
        read: { state: "ok", rows, n: rows.length, total: rows.length, page: 0, pageSize: 50 },
      }),
    );

  it("shows 'advertised: up to 100 results' on a row with a stated limit, and 'not stated' on one without", () => {
    const withHint = toPublishedRoute({ ...ROW, description: "Places up to 100 results" });
    const without = toPublishedRoute({ ...ROW, path: "/other", description: "Curated JSON directory" });
    const markup = render([withHint, without]);
    expect(markup).toContain("Advertised size");
    expect(markup).toMatch(/data-size-hint="true"[^>]*>advertised: up to 100 results</);
    expect(markup).toMatch(/data-size-hint="true"[^>]*>not stated</);
    expect(markup).not.toContain(">up to 100 results<");
  });

  it("says on the page that a size hint is the seller's prose, not a measured size", () => {
    const markup = render([toPublishedRoute(ROW)]);
    // renderToStaticMarkup escapes the apostrophe in "seller's", so assert on the unquoted spans.
    expect(markup).toContain("A size hint is parsed from the seller");
    expect(markup).toContain("advertised limit in its own words");
    expect(markup).toContain("not a measured payload size");
  });
});
