import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import {
  baseOptions,
  readThemeTokens,
  seriesColor,
  themeColors,
  THEME_VAR_NAMES,
} from "@/components/charts/apex-theme";

/**
 * The guards for the 2026-12-12 chart migration (one library, one theme).
 *
 * 1. `apex-theme` is the only theming point: `baseOptions()` must carry every section Apex needs, and
 *    the colours it returns must be the app's CSS variables — read at call time, so `data-theme` can
 *    flip them.
 * 2. No component carries a colour literal. A stray `#5b8cff` in a chart is a second theme, and that is
 *    the thing this change exists to end. The scan covers the chart components only; pre-existing SVG
 *    panels elsewhere are not part of this migration.
 * 3. Recharts is gone from the tree.
 */

const CSS_VARS: Record<string, string> = {
  "--bg": "#0a0b0e",
  "--panel": "#111318",
  "--text": "#e6e8ee",
  "--muted": "#8b90a0",
  "--border": "#232733",
  "--accent": "#5b8cff",
};

const saved = {
  document: (globalThis as { document?: unknown }).document,
  getComputedStyle: (globalThis as { getComputedStyle?: unknown }).getComputedStyle,
};

beforeAll(() => {
  // Node has no CSS engine. A minimal stand-in is enough: the theme parses `#rrggbb` values directly
  // and only needs a probe element for `var()` chains, which the app's tokens do not use at the root.
  (globalThis as { document?: unknown }).document = {
    documentElement: {},
    body: {},
  };
  (globalThis as { getComputedStyle?: unknown }).getComputedStyle = () => ({
    getPropertyValue: (name: string) => CSS_VARS[name] ?? "",
  });
});

afterAll(() => {
  (globalThis as { document?: unknown }).document = saved.document;
  (globalThis as { getComputedStyle?: unknown }).getComputedStyle = saved.getComputedStyle;
});

describe("apex-theme", () => {
  it("baseOptions returns every required Apex section", () => {
    const options = baseOptions();
    for (const key of ["chart", "grid", "tooltip", "xaxis", "yaxis", "legend"]) {
      expect(options, `missing ${key}`).toHaveProperty(key);
    }
    // Also the defaults that keep greyscale honest: numbers off the hover path.
    expect(options).toHaveProperty("colors");
    expect(options).toHaveProperty("stroke");
    expect(options).toHaveProperty("fill");
    expect(options).toHaveProperty("dataLabels");
    expect((options as { dataLabels?: { enabled?: boolean } }).dataLabels?.enabled).toBe(false);
  });

  it("reads the app's CSS variables at call time", () => {
    const first = baseOptions();
    expect((first.grid as { borderColor?: string }).borderColor).toBe(CSS_VARS["--border"]);
    expect((first.chart as { foreColor?: string }).foreColor).toBe(CSS_VARS["--muted"]);
    expect(first.colors?.[0]).toBe(CSS_VARS["--accent"]);

    const tokens = readThemeTokens();
    expect(Object.keys(tokens).sort()).toEqual(Object.keys(THEME_VAR_NAMES).sort());
    for (const value of Object.values(tokens)) expect(value).toMatch(/^#[0-9a-f]{6}$/);

    // Flip `<html>` to a light canvas: a theme read once at import would keep saying "dark".
    const dark = CSS_VARS["--bg"];
    CSS_VARS["--bg"] = "#ffffff";
    try {
      expect((baseOptions().tooltip as { theme?: string }).theme).toBe("light");
    } finally {
      CSS_VARS["--bg"] = dark;
    }
  });

  it("exposes a small deterministic palette for series", () => {
    const palette = themeColors();
    expect(palette.length).toBeGreaterThanOrEqual(4);
    expect(seriesColor(0)).toBe(CSS_VARS["--accent"]);
    expect(seriesColor(palette.length)).toBe(seriesColor(0));
    expect(new Set(palette).size).toBeGreaterThanOrEqual(4);
  });

  it("passes tools all options through baseOptions, including the legend default", () => {
    const options = baseOptions();
    expect((options.legend as { labels?: unknown }).labels).toBeTruthy();
    expect((options.xaxis as { labels?: unknown }).labels).toBeTruthy();
    expect((options.yaxis as { labels?: unknown }).labels).toBeTruthy();
  });
});

const SRC = path.resolve(process.cwd(), "src");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("chart migration", () => {
  it("no chart component carries a colour literal", () => {
    const files = [
      path.join(SRC, "components/charts/AreaLine.tsx"),
      path.join(SRC, "components/VolumeChart.tsx"),
    ];
    for (const file of files) {
      expect(fs.existsSync(file), `${file} missing`).toBe(true);
      const source = fs.readFileSync(file, "utf8");
      // Six/eight-digit hex is unambiguous colour; three-digit hex collides with issue refs (`#659`).
      const hex = source.match(/#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b/g) ?? [];
      expect(hex, `${path.relative(SRC, file)} carries ${hex.join(", ")}`).toEqual([]);
    }
    // The theme is the one file allowed to hold fallback values.
    expect(fs.readFileSync(path.join(SRC, "components/charts/apex-theme.ts"), "utf8")).toMatch(/#[0-9a-fA-F]{6}/);
  });

  it("Apex components are client-only", () => {
    for (const rel of ["components/charts/AreaLine.tsx", "components/VolumeChart.tsx"]) {
      const source = fs.readFileSync(path.join(SRC, rel), "utf8");
      expect(source.startsWith('"use client"'), `${rel} is not a client component`).toBe(true);
    }
    const areaLine = fs.readFileSync(path.join(SRC, "components/charts/AreaLine.tsx"), "utf8");
    expect(areaLine).toContain("ssr: false");
    expect(areaLine).toContain("dynamic(");
  });

  it("the admin sparkline is the hand-rolled SVG primitive and nothing imports recharts", () => {
    const sparkPath = path.join(SRC, "components/admin/Sparkline.tsx");
    expect(fs.existsSync(sparkPath)).toBe(true);
    const spark = fs.readFileSync(sparkPath, "utf8");
    expect(spark).toContain("<svg");
    expect(spark).not.toMatch(/apex|recharts/i);
    const offenders = walk(SRC).filter((file) => /recharts/i.test(fs.readFileSync(file, "utf8")));
    expect(offenders.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});
