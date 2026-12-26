#!/usr/bin/env node
/**
 * Read x402helper's manifest as app-scoped prefixes and write the 402board atlas files (#1336).
 *
 * The manifest (`https://x402helper.xyz/.well-known/x402`, 101,430,830 bytes, `generatedAt`
 * 2026-12-20T19:45:33.277Z at the #2036 refresh) is app-scoped: 36,082 `/<prefix>/<path>` routes under
 * 1,949 `/<6-hex>/` prefixes plus 12 plain routes, and its `servers` are only the proxy's
 * (`nginx402.com`, `x402helper.xyz`). There is no per-app host, so every app route keeps
 * `origin unverified`; a prefix is never a host. `check-x402helper-apps.mjs --live` fails when the
 * live manifest's generatedAt/sha256 differ or its resource count moves past DRIFT_POLICY.
 *
 * Outputs:
 *   apps/console/data/x402helper-apps.generated.json      — source, generatedAt, totals, prefix
 *                                                              index, duplicate route sets, plain routes
 *   apps/console/data/x402helper-app-routes.generated.json — compact routes grouped by prefix
 *
 *   node scripts/gen-x402helper-apps.mjs --fetch                 # read the live manifest and write
 *   node scripts/gen-x402helper-apps.mjs --manifest /path/manifest.json
 *   node scripts/gen-x402helper-apps.mjs --check                 # offline: validate committed files
 *   node scripts/gen-x402helper-apps.mjs --manifest /path/manifest.json --check
 *
 * Exit 0 written/in step · 1 out of step or invalid · 2 unreadable input.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  X402HELPER_MANIFEST_URL,
  deriveX402helperApps,
  validateX402helperArtifacts,
} from "./lib/x402helper-apps.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SUMMARY_OUT = join(ROOT, "apps/console/data/x402helper-apps.generated.json");
const ROUTES_OUT = join(ROOT, "apps/console/data/x402helper-app-routes.generated.json");
const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const CHECK = args.includes("--check");
const FETCH = args.includes("--fetch");
const SOURCE = flag("--manifest") ?? null;

const fail = (code, message) => {
  console.error(`x402helper-apps: ${message}`);
  process.exit(code);
};

const fmt = (value) => value.toLocaleString("en-US");

function readRawSource() {
  if (SOURCE) {
    try {
      return readFileSync(SOURCE);
    } catch (error) {
      fail(2, `cannot read manifest at ${SOURCE} — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return null;
}

function render(summary, routes) {
  return {
    summaryText: `${JSON.stringify(summary, null, 2)}\n`,
    routesText: `${JSON.stringify(routes)}\n`,
  };
}

function committed() {
  if (!existsSync(SUMMARY_OUT)) fail(2, `missing ${SUMMARY_OUT} — run node scripts/gen-x402helper-apps.mjs --fetch`);
  if (!existsSync(ROUTES_OUT)) fail(2, `missing ${ROUTES_OUT} — run node scripts/gen-x402helper-apps.mjs --fetch`);
  let summary;
  let routes;
  try {
    summary = JSON.parse(readFileSync(SUMMARY_OUT, "utf8"));
    routes = JSON.parse(readFileSync(ROUTES_OUT, "utf8"));
  } catch (error) {
    fail(2, `committed x402helper files are unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  return { summary, routes };
}

function summaryLine(summary) {
  const t = summary.totals;
  return (
    `${fmt(t.prefixedRoutes)} app-prefixed routes under ${fmt(t.appPrefixes)} app prefixes ` +
    `(manifest generatedAt ${summary.source.generatedAt}), ` +
    `${fmt(t.sharedRouteSets)} duplicate route sets over ${fmt(t.duplicatePrefixes)} prefixes flagged, ` +
    `origin unverified`
  );
}

async function main() {
  let raw = readRawSource();
  if (!raw && FETCH && !CHECK) {
    try {
      const response = await fetch(X402HELPER_MANIFEST_URL, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      raw = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      fail(2, `fetch ${X402HELPER_MANIFEST_URL} failed — ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!raw) {
    if (!CHECK) {
      fail(2, `no manifest source — pass --fetch or --manifest <file>`);
    }
    const { summary, routes } = committed();
    const problems = validateX402helperArtifacts({ summary, routes });
    if (problems.length > 0) {
      console.error(`x402helper-apps: ${problems.length} problem(s) in the committed artefacts`);
      for (const problem of problems.slice(0, 20)) console.error(`  - ${problem}`);
      process.exit(1);
    }
    console.log(
      `x402helper-apps: manifest not present in this environment — validated committed artefacts — ${summaryLine(summary)}`,
    );
    process.exit(0);
  }

  let manifest;
  try {
    manifest = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    fail(2, `manifest is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
  const sha256 = createHash("sha256").update(raw).digest("hex");
  let derived;
  try {
    derived = deriveX402helperApps(manifest, { bytes: raw.byteLength, sha256 });
  } catch (error) {
    fail(2, `manifest cannot be derived — ${error instanceof Error ? error.message : String(error)}`);
  }
  const { summaryText, routesText } = render(derived.summary, derived.routes);

  if (CHECK) {
    const { summary, routes } = committed();
    const problems = validateX402helperArtifacts({ summary, routes, manifest });
    if (readFileSync(SUMMARY_OUT, "utf8") !== summaryText) problems.push("x402helper-apps.generated.json differs from the manifest snapshot");
    if (readFileSync(ROUTES_OUT, "utf8") !== routesText) problems.push("x402helper-app-routes.generated.json differs from the manifest snapshot");
    if (problems.length > 0) {
      console.error(`x402helper-apps: ${problems.length} problem(s) — regenerate with node scripts/gen-x402helper-apps.mjs --fetch`);
      for (const problem of problems.slice(0, 20)) console.error(`  - ${problem}`);
      process.exit(1);
    }
    console.log(`x402helper-apps: in step — ${summaryLine(summary)}`);
    process.exit(0);
  }

  const problems = validateX402helperArtifacts({ summary: derived.summary, routes: derived.routes });
  if (problems.length > 0) {
    console.error(`x402helper-apps: derived artefacts failed validation (${problems.length})`);
    for (const problem of problems.slice(0, 20)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  writeFileSync(SUMMARY_OUT, summaryText);
  writeFileSync(ROUTES_OUT, routesText);
  console.log(`x402helper-apps: wrote ${SUMMARY_OUT.replace(`${ROOT}/`, "")} and ${ROUTES_OUT.replace(`${ROOT}/`, "")} — ${summaryLine(derived.summary)}`);
}

await main();
