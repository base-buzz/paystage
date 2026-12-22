"use client";

import { useEffect, useState } from "react";
import type { ApexOptions } from "apexcharts";

/**
 * The one place a chart colour is written.
 *
 * The Master's 2026-12-12 decision replaces the previous chart library with ApexCharts so the console has **one** chart
 * library and **one** theme. Every option Apex needs that refers to the app's palette is resolved here,
 * from the CSS custom properties the shell already paints with — no component may carry a colour literal.
 *
 * Values are read **at call time**, not module load: `AdminThemeToggle` flips `data-theme` on `<html>`,
 * so a chart built once at import would keep the dark palette after a switch to light. `useApexTheme()`
 * re-reads on that attribute change (and on an OS colour-scheme change while the site is in "system"
 * mode) and hands components fresh tokens.
 *
 * `--text` and `--muted` are declared as `var(--lp-text, …)` chains. Browsers resolve `var()` inside a
 * custom property inconsistently, so the raw value is parsed when possible and otherwise resolved by a
 * hidden probe element — the value returned is always an explicit `#rrggbb`, which is what Apex's SVG
 * renderer needs (it cannot resolve `var()` in a presentation attribute).
 */

export const THEME_VAR_NAMES = {
  bg: "--bg",
  panel: "--panel",
  text: "--text",
  muted: "--muted",
  border: "--border",
  accent: "--accent",
} as const;

export type ApexThemeTokens = Record<keyof typeof THEME_VAR_NAMES, string>;

/**
 * Server render and pre-CSS test environment fallbacks. These are the values `globals.css` declares on
 * `:root`; they exist only so that a server pass (or a unit test without a browser) produces a valid
 * option object instead of throwing. The browser re-reads the live values before anything is painted.
 */
const FALLBACK: ApexThemeTokens = {
  bg: "#0a0b0e",
  panel: "#111318",
  text: "#e6e8ee",
  muted: "#8b90a0",
  border: "#232733",
  accent: "#5b8cff",
};

type Rgb = { r: number; g: number; b: number };

function parseColor(input: string): Rgb | null {
  const value = input.trim();
  if (!value) return null;

  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
      };
    }
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
      };
    }
    return null;
  }

  const match = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(value);
  if (match) {
    return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]) };
  }

  return null;
}

function toHex(rgb: Rgb): string {
  const channel = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`;
}

/** Resolve one custom property against `<html>`; `null` means "ask the fallback". */
function readCssVar(name: string): string | null {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return null;

  const root = document.documentElement;
  if (!root) return null;
  const raw = getComputedStyle(root).getPropertyValue(name).trim();
  if (raw && !/var\(/i.test(raw)) {
    const parsed = parseColor(raw);
    if (parsed) return toHex(parsed);
  }

  // `var()` chains (and `oklch()`/`color()` values) resolve only when used by a real property, so let
  // the engine compute a `color` on a throwaway node and read that back.
  if (!document.body) return null;
  const probe = document.createElement("div");
  probe.style.color = `var(${name})`;
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  document.body.appendChild(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  const parsed = parseColor(resolved);
  return parsed ? toHex(parsed) : null;
}

/** Read the six palette tokens the shell paints with, right now. */
export function readThemeTokens(): ApexThemeTokens {
  const tokens = { ...FALLBACK };
  for (const key of Object.keys(THEME_VAR_NAMES) as (keyof ApexThemeTokens)[]) {
    const value = readCssVar(THEME_VAR_NAMES[key]);
    if (value) tokens[key] = value;
  }
  return tokens;
}

/** Relative luminance of a parsed colour, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const rgb = parseColor(hex);
  if (!rgb) return 0;
  const channel = (n: number) => {
    const v = n / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

function mix(from: string, to: string, amount: number): string {
  const a = parseColor(from);
  const b = parseColor(to);
  if (!a || !b) return from;
  return toHex({
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
  });
}

/**
 * The series palette. Four steps that stay distinguishable in greyscale: the accent, full text, two
 * accent/text blends, then a muted step. Callers print the values as well, so colour is never the only
 * encoding — and the dual-axis rule (plan §8.4) is geometry: a secondary series is dashed with no fill.
 */
export function themeColors(tokens: ApexThemeTokens = readThemeTokens()): string[] {
  return [
    tokens.accent,
    tokens.text,
    mix(tokens.accent, tokens.text, 0.45),
    tokens.muted,
    mix(tokens.accent, tokens.muted, 0.5),
    mix(tokens.text, tokens.muted, 0.5),
  ];
}

/**
 * Gridline colour: a little brighter than the border token so gridlines are visible against the
 * panel without competing with the data; a chart whose gridlines vanish cannot be read by eye.
 */
export function gridLineColor(tokens: ApexThemeTokens = readThemeTokens()): string {
  return mix(tokens.border, tokens.muted, 0.35);
}

/** Palette entry `i`, cycling through the small theme palette. */
export function seriesColor(index: number, tokens: ApexThemeTokens = readThemeTokens()): string {
  const palette = themeColors(tokens);
  return palette[Math.abs(index) % palette.length];
}

/** True when the canvas is light, so Apex's built-in tooltip can pick the readable variant. */
export function isLightTheme(tokens: ApexThemeTokens = readThemeTokens()): boolean {
  return luminance(tokens.bg) > 0.5;
}

/**
 * Apex defaults shared by every chart. Components spread these and override only their own axes,
 * formatters and series — no colour is decided in a component.
 */
export function baseOptions(tokens: ApexThemeTokens = readThemeTokens()): ApexOptions {
  const colors = themeColors(tokens);
  return {
    chart: {
      background: "transparent",
      foreColor: tokens.muted,
      fontFamily: "inherit",
      toolbar: { show: false },
      zoom: { enabled: false },
      animations: { enabled: false },
      parentHeightOffset: 0,
      sparkline: { enabled: false },
    },
    colors,
    grid: {
      borderColor: tokens.border,
      strokeDashArray: 3,
      padding: { top: 4, right: 44, bottom: 0, left: 12 },
      xaxis: { lines: { show: false } },
      yaxis: { lines: { show: true } },
    },
    tooltip: {
      theme: isLightTheme(tokens) ? "light" : "dark",
      style: { fontSize: "12px", fontFamily: "inherit" },
      x: { show: true },
      marker: { show: true },
    },
    xaxis: {
      labels: { style: { colors: tokens.muted, fontSize: "11px" } },
      axisBorder: { color: tokens.border },
      axisTicks: { show: false },
      tooltip: { enabled: false },
    },
    yaxis: {
      labels: { style: { colors: tokens.muted, fontSize: "11px" } },
      axisBorder: { show: false },
      axisTicks: { show: false },
    },
    legend: {
      labels: { colors: tokens.text },
      markers: { size: 5 },
      itemMargin: { horizontal: 8, vertical: 2 },
      horizontalAlign: "left",
    },
    stroke: { curve: "smooth", width: 2, lineCap: "round" },
    fill: { type: "solid", opacity: 0.12 },
    dataLabels: { enabled: false },
    states: {
      hover: { filter: { type: "none" } },
      active: { filter: { type: "none" } },
    },
  };
}

/**
 * Live theme tokens for a client component. Re-reads when `data-theme` (or the class list) changes on
 * `<html>`, which is exactly what `AdminThemeToggle` and the public header's theme control flip, and
 * when the OS scheme changes while the site follows it.
 */
export function useApexTheme(): ApexThemeTokens {
  const [tokens, setTokens] = useState<ApexThemeTokens>(() => readThemeTokens());

  useEffect(() => {
    const reread = () => setTokens(readThemeTokens());
    reread();

    const observer = new MutationObserver(reread);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class", "data-admin"],
    });

    const media =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: light)")
        : null;
    media?.addEventListener?.("change", reread);

    return () => {
      observer.disconnect();
      media?.removeEventListener?.("change", reread);
    };
  }, []);

  return tokens;
}
