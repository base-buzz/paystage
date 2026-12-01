#!/usr/bin/env node
/**
 * Every workspace package must declare what it ships.
 *
 * @paystage/mcp compiled dist/index.js and dist/index.d.ts and declared neither, so a
 * TypeScript consumer importing it got no types at all — while five sibling packages did
 * it correctly. This catches the class, not the instance.
 *
 *   node scripts/check-manifests.mjs        # exits 1 on any undeclared build output
 */

import { readFileSync, existsSync, readdirSync } from "node:fs";

const ROOT = new URL("../", import.meta.url).pathname;
const problems = [];
const checked = [];

const dirs = readdirSync(`${ROOT}packages`, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

for (const dir of dirs) {
  const manifestPath = `${ROOT}packages/${dir}/package.json`;
  if (!existsSync(manifestPath)) continue;
  const m = JSON.parse(readFileSync(manifestPath, "utf8"));
  const dist = `${ROOT}packages/${dir}/dist`;
  const hasDist = existsSync(dist);
  const dts = hasDist && readdirSync(dist).some((f) => f.endsWith(".d.ts"));
  const entry = hasDist && existsSync(`${dist}index.js`);
  checked.push(m.name);

  if (!dts) continue; // nothing to declare

  if (entry && !m.main) problems.push(`${m.name}: ships dist/index.js but declares no "main"`);
  if (!m.types && !m.typings) {
    problems.push(`${m.name}: ships .d.ts files but declares no "types" — importers get no types`);
  }
  // Provenance binds the tarball to a repository; npm rejects the publish with E422 when
  // repository.url is missing, which presents as an auth failure and is not one.
  const versioned = m.version !== undefined;
  if (versioned && m.repository?.url === undefined) {
    problems.push(`${m.name}: declares no "repository" — provenance validation will reject it`);
  }

  if (entry && !m.exports) {
    problems.push(`${m.name}: declares no "exports" map — resolution falls back to legacy main`);
  }
}

/**
 * The MCP Registry rejects a `description` over 100 characters with a 422 — found by a release failing on it.
 * A schema rule belongs in the local check, not in the deploy log.
 */
for (const dir of dirs) {
  const serverPath = `${ROOT}packages/${dir}/server.json`;
  if (!existsSync(serverPath)) continue;
  const server = JSON.parse(readFileSync(serverPath, "utf8"));
  const desc = server.description ?? "";
  if (desc.length > 100) {
    problems.push(`packages/${dir}/server.json: registry description is ${desc.length} chars (limit 100)`);
  }
  if (desc.length === 0) {
    problems.push(`packages/${dir}/server.json: registry description is empty`);
  }

  /**
   * **Freshness (#608).** `server.json` is what Glama and PulseMCP crawl, so a manifest that names an older version than the package is a silent listing
   * downgrade — the registry keeps advertising what we shipped three releases ago, and nothing fails. Comparing the two version strings is the cheapest
   * possible detector and needs no network.
   */
  const pkgPath = `${ROOT}packages/${dir}/package.json`;
  if (existsSync(pkgPath)) {
    const pkgVersion = JSON.parse(readFileSync(pkgPath, "utf8")).version;
    const declared = server.version ?? server.packages?.[0]?.version ?? null;
    if (declared === null) {
      problems.push(`packages/${dir}/server.json: no version declared (package.json says ${pkgVersion})`);
    } else if (declared !== pkgVersion) {
      problems.push(`packages/${dir}/server.json: version ${declared} is stale — package.json is ${pkgVersion}`);
    }
  }
}

if (problems.length === 0) {
  console.log(`manifests ok: ${checked.length} packages declare what they ship`);
  process.exit(0);
}

console.error("package manifest problems:");
for (const p of problems) console.error(`  · ${p}`);
process.exit(1);
