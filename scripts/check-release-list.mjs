#!/usr/bin/env node
/**
 * Every package in the release list must exist on npm (#release-list).
 *
 *   node scripts/check-release-list.mjs            # check the lists in .github/workflows/release.yml
 *   node scripts/check-release-list.mjs --json
 *
 * **Why this check exists.** The publish step runs under `set -euo pipefail` and skips versions already on npm, so a name that is **not on npm at all** cannot be skipped:
 * it fails with E404 and takes every later package in dependency order with it. That happened on 2026-11-21 (eliza-plugin killed preflight 0.5.4) and it was armed
 * again on 2026-12-02: `x402-guarded-client` sat in the list ahead of `x-evm`, `auth-watch`, `velocity`, `trade-preflight`, `skill` and `mcp`, and is not on npm.
 *
 * A comment above the list did not prevent that; a failing check will. **A brand-new scoped package cannot be published by a Trusted Publisher** — there is nothing
 * for npm to attach the publisher to — so the order is: manual bootstrap publish, trusted publisher entry, then the list.
 */
import { readFileSync } from "node:fs";

const WORKFLOW = new URL("../.github/workflows/release.yml", import.meta.url).pathname;
const registry = process.env.NPM_REGISTRY ?? "https://registry.npmjs.org";
const asJson = process.argv.includes("--json");

const yml = readFileSync(WORKFLOW, "utf8");
const lists = [...yml.matchAll(/PKGS="([^"]+)"/g)].map((m) => m[1].trim().split(/\s+/));

if (lists.length === 0) {
  console.error("check-release-list: no PKGS line found — the check cannot verify what it cannot read");
  process.exit(2);
}

const names = [...new Set(lists.flat())];
const missing = [];
for (const name of names) {
  const full = `@paystage/${name}`;
  try {
    const res = await fetch(`${registry}/${encodeURIComponent(full)}`, { signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) missing.push({ name: full, status: 404 });
    else if (!res.ok) missing.push({ name: full, status: res.status });
  } catch {
    console.error(`check-release-list: could not reach the registry for ${full} — unverified, not a pass`);
    process.exit(2);
  }
}

if (asJson) console.log(JSON.stringify({ checked: names.length, missing }, null, 2));

if (missing.length > 0) {
  for (const entry of missing) console.error(`  ${entry.name} is in the release list but answers ${entry.status} on npm`);
  console.error(
    `check-release-list: ${missing.length} name(s) would fail the publish job with E404 and take every later package with it — ` +
      `bootstrap-publish first, add the Trusted Publisher, then list it`,
  );
  process.exit(1);
}
console.log(`check-release-list: ${names.length} package(s) in the release list, all present on npm`);
