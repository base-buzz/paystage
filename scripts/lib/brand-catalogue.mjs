/**
 * The pack's file list, and the files in `brand/` that are deliberately not in it.
 *
 * This file is the single source of truth for three things that used to drift apart:
 *
 *   1. `scripts/lib/brand-pack.mjs` builds the zip by walking `PACK_ENTRIES`;
 *   2. `/brand` renders its file table from `brand/pack-manifest.json`, which
 *      `scripts/gen-brand-pack-manifest.mjs` derives from the entries actually in the zip;
 *   3. `scripts/check-brand-assets.mjs` fails when the zip, the manifest and the page disagree,
 *      and when a file in `brand/` is neither packed nor listed in `PACK_EXCLUSIONS`.
 *
 * A pack entry is one of:
 *
 *   - `generated` — an SVG drawn at request time from `scripts/lib/mark.mjs` and `brand/brand.json`;
 *   - `embedded`  — bytes copied from `brand/<source>` and embedded in the Worker by
 *                   `scripts/gen-brand-png-module.mjs` (PNG, ICO, PDF, or a prose/JSON file);
 *   - `literal`   — text this module itself yields (the licence, the README, brand/brand.json).
 *
 * `repoEquivalents` names the file(s) in `brand/` that hold the same drawing on disk, so the
 * coverage check can tell "packed under another name" from "silently forgotten". Exclusions are
 * matched against a path relative to `brand/`, and every reason is prose a reader can act on.
 *
 * Pure data: no filesystem, no Node built-ins, so the Next page can import it too.
 */

/** @typedef {"generated" | "embedded" | "literal"} PackEntryKind */
/** @typedef {"svg" | "png" | "ico" | "pdf" | "json" | "text"} PackFormat */

const entry = (name, format, kind, use, extra = {}) => ({ name, format, kind, use, ...extra });

/** The entries, in zip order. Sized dimension strings are measured, never typed. */
export const PACK_ENTRIES = Object.freeze([
  entry("README.txt", "text", "literal", "How to use the pack, and what a fork must keep"),
  entry("VERSION", "text", "literal", "The mark spec date this pack follows"),
  entry("LICENCE", "text", "literal", "MIT licence: the ticket, the lockups, the tile and the code"),
  entry("LICENCE-LUCIDE", "text", "literal", "ISC notice for the Lucide fingerprint print"),
  entry("brand/brand.json", "json", "literal", "The eight values a fork edits"),
  entry("AGENTS.md", "text", "embedded", "The rebrand contract for the agent doing the fork", {
    source: "AGENTS.md",
  }),
  entry("BRAND.md", "text", "embedded", "The normative brand spec a fork must preserve", {
    source: "BRAND.md",
  }),
  entry("brand.schema.json", "json", "embedded", "JSON Schema that validates brand/brand.json", {
    source: "brand.schema.json",
  }),

  entry("svg/mark.svg", "svg", "generated", "Active ticket, full colour", {
    repoEquivalents: ["mark-full.svg"],
  }),
  entry("svg/mark-revoked.svg", "svg", "generated", "Revoked state: the print turns red", {
    repoEquivalents: ["mark-full-revoked.svg"],
  }),
  entry("svg/mark-expired.svg", "svg", "generated", "Expired state: the print turns grey", {
    repoEquivalents: ["mark-full-expired.svg"],
  }),
  entry("svg/mark-mono.svg", "svg", "generated", "One-colour ticket: ink body, paper print knockout", {
    repoEquivalents: ["mark-full-mono.svg"],
  }),
  entry("svg/mark-reduced.svg", "svg", "generated", "Reduced tier below 142 px, print stroke thickened", {
    repoEquivalents: ["mark-reduced.svg"],
  }),
  entry("svg/mark-icon.svg", "svg", "generated", "Square tile master for favicons, PassKit and avatars", {
    repoEquivalents: ["mark-icon.svg"],
  }),
  entry("svg/lockup-vertical.svg", "svg", "generated", "Symbol above, wordmark beneath, pinned to the symbol's width", {
    repoEquivalents: ["lockup-vertical.svg"],
  }),
  entry("svg/lockup-horizontal.svg", "svg", "generated", "Symbol left, wordmark right; for headers", {
    repoEquivalents: ["lockup-horizontal.svg"],
  }),
  entry("svg/lockup-mono.svg", "svg", "generated", "One-colour horizontal lockup for print", {
    repoEquivalents: ["lockup-mono.svg"],
  }),
  entry("svg/favicon.svg", "svg", "generated", "Scalable favicon: the tile drawing, no raster needed", {
    repoEquivalents: ["favicon.svg"],
  }),
  entry("svg/wordmark.svg", "svg", "generated", "The wordmark alone, transparent background", {
    repoEquivalents: ["wordmark.svg"],
  }),
  entry("svg/og-1200x630.svg", "svg", "embedded", "Editable source of the 1200 × 630 social card", {
    source: "og-1200x630.svg",
  }),
  entry("svg/og-1200x1200.svg", "svg", "embedded", "Editable source of the 1200 × 1200 social card", {
    source: "og-1200x1200.svg",
  }),

  entry("png/mark-full-240.png", "png", "embedded", "Full ticket at the 240 px marketing size", {
    source: "mark-full-240.png",
  }),
  entry("png/mark-full-142.png", "png", "embedded", "Full ticket at its 142 px floor", {
    source: "mark-full-142.png",
  }),
  entry("png/mark-reduced-89.png", "png", "embedded", "Reduced ticket at 89 px", {
    source: "mark-reduced-89.png",
  }),
  entry("png/mark-reduced-64.png", "png", "embedded", "Reduced ticket at its 64 px floor", {
    source: "mark-reduced-64.png",
  }),
  entry("png/mark-full-240-revoked.png", "png", "embedded", "Revoked proof at 240 px", {
    source: "mark-full-240-revoked.png",
  }),
  entry("png/mark-full-240-expired.png", "png", "embedded", "Expired proof at 240 px", {
    source: "mark-full-240-expired.png",
  }),
  entry("png/mark-icon-87.png", "png", "embedded", "PassKit icon slot at 87 px", {
    source: "mark-icon-87.png",
  }),
  entry("png/mark-icon-58.png", "png", "embedded", "PassKit icon slot at 58 px", {
    source: "mark-icon-58.png",
  }),
  entry("png/mark-icon-29.png", "png", "embedded", "PassKit icon slot at 29 px", {
    source: "mark-icon-29.png",
  }),
  entry("png/favicon-16.png", "png", "embedded", "Browser tab icon at 16 px", { source: "favicon-16.png" }),
  entry("png/favicon-32.png", "png", "embedded", "Browser tab and taskbar at 32 px", { source: "favicon-32.png" }),
  entry("png/favicon-48.png", "png", "embedded", "Legacy desktop shortcut at 48 px", { source: "favicon-48.png" }),
  entry("png/favicon-180.png", "png", "embedded", "Apple touch icon at 180 px", { source: "favicon-180.png" }),
  entry("png/favicon-512.png", "png", "embedded", "PWA and high-DPI icon at 512 px", { source: "favicon-512.png" }),
  entry("png/avatar-512.png", "png", "embedded", "Profile avatar at 512 px (GitHub, npm)", {
    source: "avatar-512.png",
  }),
  entry("png/avatar-128.png", "png", "embedded", "Profile avatar at 128 px (Slack, chat)", {
    source: "avatar-128.png",
  }),
  entry("png/og-1200x630.png", "png", "embedded", "Open Graph card, 1.91:1", { source: "og-1200x630.png" }),
  entry("png/og-1200x1200.png", "png", "embedded", "Square social card for feeds that crop", {
    source: "og-1200x1200.png",
  }),

  entry("favicon.ico", "ico", "embedded", "16 + 32 + 48 px in one container, for /favicon.ico", {
    source: "favicon.ico",
  }),
  entry("pdf/mark-mono.pdf", "pdf", "embedded", "Print-ready one-colour ticket on a 356 × 208 pt page", {
    source: "mark-mono.pdf",
  }),
]);

/**
 * Files in `brand/` that are not distribution assets. Each reason says why it is absent; a rule
 * that matches nothing, or that shadows a packed file, is a failure in the check.
 */
export const PACK_EXCLUSIONS = Object.freeze([
  {
    match: /^loop\//,
    reason:
      "storyboard and animation frames for the site's mock surface (243 files, ~4 fps); regenerated by scripts/render-loop.mjs, not brand downloads",
  },
  {
    match: /^asset-manifest\.json$/,
    reason:
      "the repository's freshness ledger: it hashes this checkout's generated assets against this checkout's masters and is rewritten by npm run brand:rebuild",
  },
  {
    match: /^pack-manifest\.json$/,
    reason:
      "the pack's own file table, rendered by /brand and checked against the zip; a copy inside the zip would only list itself",
  },
  {
    match: /^REVIEW\.md$/,
    reason: "a dated internal review record of the mark change, including ops-volume paths; not a fork-facing asset",
  },
  {
    match: /^sheet-ticket\.png$/,
    reason: "a review contact sheet showing the mark at every size; it is for looking at, not for redistribution",
  },
  {
    match: /^lockup-(?:vertical|horizontal|mono)\.png$/,
    reason: "raster lockups derived from the SVG masters; the pack ships the vectors, which scale without a second copy",
  },
  {
    match: /^wordmark-(?:solid|split|plain)\.svg$/,
    reason: "paper-background variants of the canonical transparent svg/wordmark.svg; a fork regenerates them from brand/brand.json",
  },
]);

/** True when the entry's bytes come from a file in `brand/` (and so must be embedded in the Worker). */
export const isEmbedded = (item) => item.kind === "embedded";

/** The `brand/`-relative source files that `gen-brand-png-module.mjs` embeds, in entry order. */
export const PACK_EMBEDDED_NAMES = Object.freeze(PACK_ENTRIES.filter(isEmbedded).map((item) => item.source));

/** The generated SVG masters, keyed by the name `packSvgMasters()` returns. */
export const PACK_GENERATED_SVG_NAMES = Object.freeze(
  PACK_ENTRIES.filter((item) => item.kind === "generated").map((item) => item.name.replace(/^svg\//, "")),
);

/**
 * @param {string} relativePath path below `brand/`
 * @returns {{ reason: string } | null} the exclusion that covers it, or null
 */
export function exclusionFor(relativePath) {
  return PACK_EXCLUSIONS.find((rule) => rule.match.test(relativePath)) ?? null;
}

/** Every `brand/`-relative path a pack entry accounts for: embedded sources and generated equivalents. */
export function packedBrandPaths() {
  const paths = new Set();
  for (const item of PACK_ENTRIES) {
    if (item.source) paths.add(item.source);
    for (const equivalent of item.repoEquivalents ?? []) paths.add(equivalent);
  }
  return paths;
}
