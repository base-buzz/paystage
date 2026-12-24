#!/usr/bin/env node
/**
 * Visual baseline gate (#1199).
 *
 * Every admin and paystage.xyz property route has a committed 1624×1050 and 390×844 screenshot under
 * `apps/console/tests/visual-baselines/`. This script captures the current pixels and compares each
 * route to its baseline; a route whose pixels differ by more than **2%** breaks the build. A missing
 * baseline fails the comparison: a new route cannot ship without one.
 *
 * `--check-manifest` is the no-browser half: it validates that the manifest names every route and
 * viewport, and reports any image that is not committed as UNVERIFIED rather than a pass.
 *
 *   node scripts/check-visual.mjs                       # capture + compare (needs Chromium + built console)
 *   node scripts/check-visual.mjs --captures <dir>      # compare existing captures, no browser
 *   node scripts/check-visual.mjs --check-manifest      # manifest coverage only, no browser or server
 *                                                      # missing PNGs are reported UNVERIFIED (exit 0)
 *   node scripts/check-visual.mjs --update              # capture and replace the baselines
 *
 * Exit 0 clean · 1 pixel diff > 2% or missing baseline · 2 could not capture/read images.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { deriveVisualRoutes, baselineFilename, REPO_ROOT, VIEWPORTS } from "./visual-routes.mjs";

export const BASELINE_DIR = join(REPO_ROOT, "apps/console/tests/visual-baselines");
export const MANIFEST_PATH = join(BASELINE_DIR, "manifest.json");
export const DIFF_THRESHOLD = 0.02;
/** A channel difference up to 16/255 is antialiasing/font raster noise, not a layout change. */
export const CHANNEL_DELTA = 16;

async function rawRgba(input) {
  return sharp(input, { failOnError: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}

/** Compare two PNG buffers or paths. `changed` is the fraction of pixels differing by more than CHANNEL_DELTA. */
export async function comparePngs(a, b, { threshold = DIFF_THRESHOLD, channelDelta = CHANNEL_DELTA } = {}) {
  const [left, right] = await Promise.all([rawRgba(a), rawRgba(b)]);
  const { width: aw, height: ah, channels: ac } = left.info;
  const { width: bw, height: bh, channels: bc } = right.info;
  if (aw !== bw || ah !== bh || ac !== bc) {
    return {
      width: aw,
      height: ah,
      changedPixels: aw * ah,
      totalPixels: aw * ah,
      ratio: 1,
      pass: false,
      reason: `dimension mismatch: ${aw}x${ah} vs ${bw}x${bh}`,
    };
  }
  let changed = 0;
  const total = aw * ah;
  for (let i = 0; i < total * ac; i += ac) {
    const dr = Math.abs(left.data[i] - right.data[i]);
    const dg = Math.abs(left.data[i + 1] - right.data[i + 1]);
    const db = Math.abs(left.data[i + 2] - right.data[i + 2]);
    const da = Math.abs(left.data[i + 3] - right.data[i + 3]);
    if (dr > channelDelta || dg > channelDelta || db > channelDelta || da > channelDelta) changed += 1;
  }
  const ratio = changed / total;
  return {
    width: aw,
    height: ah,
    changedPixels: changed,
    totalPixels: total,
    ratio,
    threshold,
    pass: ratio <= threshold,
    reason: ratio > threshold ? `${(ratio * 100).toFixed(2)}% of pixels changed (limit ${(threshold * 100).toFixed(0)}%)` : null,
  };
}

/** Manifest coverage for every admin and property route, plus which PNGs are committed. */
export function checkManifest({ baselineDir = BASELINE_DIR, manifestPath = join(baselineDir, "manifest.json") } = {}) {
  const problems = [];
  const missingImages = [];
  const routes = deriveVisualRoutes();
  let manifest = null;
  if (!existsSync(manifestPath)) {
    problems.push(`missing visual baseline manifest: ${relative(REPO_ROOT, manifestPath)}`);
  } else {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (error) {
      problems.push(`manifest is not valid JSON: ${error.message}`);
    }
  }
  const byId = new Map((manifest?.routes ?? []).map((route) => [route.id, route]));
  for (const route of routes) {
    const entry = byId.get(route.id);
    if (!entry) {
      problems.push(`route ${route.group}:${route.path} (${route.id}) has no baseline entry`);
      continue;
    }
    if (entry.group !== route.group || entry.host !== route.host || entry.path !== route.path) {
      problems.push(`route ${route.id}: manifest entry disagrees with the App Router (${entry.group} ${entry.host}${entry.path})`);
    }
    for (const viewport of VIEWPORTS) {
      const expected = baselineFilename(route, viewport);
      const file = entry.viewports?.[viewport.name] ?? expected;
      if (file !== expected) problems.push(`route ${route.id} ${viewport.name}: manifest names ${file}, expected ${expected}`);
      if (!existsSync(join(baselineDir, file))) missingImages.push(file);
    }
  }
  const extra = [...byId.keys()].filter((id) => !routes.some((route) => route.id === id));
  for (const id of extra) problems.push(`manifest entry ${id} does not match a current admin/property route`);
  return { routes: routes.length, manifestRoutes: manifest?.routes?.length ?? 0, problems, missingImages, extra };
}

function compareCaptureDir(capturesDir, routeIds = []) {
  const allRoutes = deriveVisualRoutes();
  const routes = routeIds.length ? allRoutes.filter((route) => routeIds.includes(route.id)) : allRoutes;
  return Promise.all(
    routes.flatMap((route) =>
      VIEWPORTS.map(async (viewport) => {
        const file = baselineFilename(route, viewport);
        const baseline = join(BASELINE_DIR, file);
        const current = join(capturesDir, file);
        if (!existsSync(baseline)) return { route: route.id, viewport: viewport.name, file, pass: false, reason: "missing committed baseline" };
        if (!existsSync(current)) return { route: route.id, viewport: viewport.name, file, pass: false, reason: "missing current capture" };
        try {
          const result = await comparePngs(baseline, current);
          return { route: route.id, viewport: viewport.name, file, ...result };
        } catch (error) {
          return { route: route.id, viewport: viewport.name, file, pass: false, reason: `could not compare: ${error.message}` };
        }
      }),
    ),
  );
}

async function main(argv = process.argv.slice(2)) {
  const flag = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
  };
  const capturesFlag = flag("captures");
  const routeIds = [...argv.reduce((set, arg, i) => {
    if (arg === "--route" && argv[i + 1]) set.add(argv[i + 1]);
    return set;
  }, new Set())];
  try {
    if (argv.includes("--update")) {
      const { captureVisual, writeBaselineManifest } = await import("./visual-baselines.mjs");
      const results = await captureVisual({ outDir: BASELINE_DIR, routes: deriveVisualRoutes(), routeIds, log: (line) => console.log(line) });
      const manifest = writeBaselineManifest(results);
      console.log(`visual: wrote ${results.length} baseline image(s) for ${manifest.routes.filter((r) => r.captured).length}/${manifest.routes.length} route(s)`);
      process.exitCode = 0;
      return;
    }
    const manifestResult = checkManifest();
    if (manifestResult.problems.length > 0) {
      console.error(`visual: baseline manifest is incomplete (${manifestResult.problems.length} problem(s))`);
      for (const problem of manifestResult.problems.slice(0, 30)) console.error(`  ${problem}`);
      process.exitCode = 1;
      return;
    }
    if (argv.includes("--check-manifest")) {
      const expected = manifestResult.routes * VIEWPORTS.length;
      if (manifestResult.missingImages.length === 0) {
        console.log(`visual: ${manifestResult.routes} route(s) × ${VIEWPORTS.length} viewport(s) all have committed baselines`);
      } else {
        console.log(
          `visual: manifest covers ${manifestResult.routes} route(s) × ${VIEWPORTS.length} viewport(s); ` +
            `${manifestResult.missingImages.length} of ${expected} baseline image(s) are not committed — ` +
            "the pixel comparison is UNVERIFIED until a browser-enabled lane runs `node scripts/check-visual.mjs --update`",
        );
      }
      process.exitCode = 0;
      return;
    }
    let capturesDir = capturesFlag ? resolve(capturesFlag) : null;
    if (!capturesDir) {
      const { captureVisual, browserPath } = await import("./visual-baselines.mjs");
      if (!browserPath()) {
        throw new Error(
          "no Chromium/Chrome found — the rendered comparison cannot run here (UNVERIFIED). " +
            "Capture in a browser-enabled lane, or compare with --captures <dir>.",
        );
      }
      capturesDir = join(REPO_ROOT, "artefacts/visual-current");
      await captureVisual({ outDir: capturesDir, routes: deriveVisualRoutes(), routeIds });
    }
    const results = await compareCaptureDir(capturesDir, routeIds);
    const failed = results.filter((result) => !result.pass);
    for (const result of results) {
      if (result.pass) continue;
      console.error(`  FAIL ${result.file} — ${result.reason}`);
    }
    if (failed.length > 0) {
      console.error(`visual: ${failed.length} of ${results.length} baseline comparison(s) failed (threshold ${(DIFF_THRESHOLD * 100).toFixed(0)}%)`);
      process.exitCode = 1;
      return;
    }
    console.log(`visual: ${results.length} baseline comparison(s) within ${(DIFF_THRESHOLD * 100).toFixed(0)}%`);
    process.exitCode = 0;
  } catch (error) {
    console.error(`visual: ${error.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
