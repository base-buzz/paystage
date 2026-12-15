#!/usr/bin/env node
/**
 * Publish the property profile as JSON, emitted at build time (#profile-publish, 2026-12-03).
 *
 * The operator asked whether the profile page can auto-publish on change. It can, without a cross-repo token: research already generates
 * `docs/state/profile-projects.json`, this copies it into the console's public assets on every build, and the profile page fetches it **in the browser** — so
 * the page is current whenever it is read, with no rebuild of that repo and no PAT.
 *
 * The shape is deliberately untouched with one exception: **each property's `state` is derived from an HTTPS probe at
 * emit time** (#1245). The generator owns the plan fields; the wire owns whether the site answers. On 2026-12-14
 * mint402.xyz answered 200 while the portfolio rendered "no site yet" — a handwritten `state` could not disagree with
 * a stale source, so now it cannot agree with a 200 without this build failing. `bin/gen-profile.mjs` remains the only
 * generator of the plan fields; the probe only overwrites the one field the wire is authoritative for.
 *
 *   node apps/console/scripts/emit-profile-projects.mjs          # writes public/profile-projects.json
 *   node apps/console/scripts/emit-profile-projects.mjs --check  # exit 1 when it is missing or stale
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveProfile, probeAllProperties } from "../../../scripts/lib/profile-probes.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
/**
 * **CI has no ops volume, so the default must be a committed copy.** The first version pointed only at `/work/ops/...`, which exists on the
 * host and not in GitHub Actions — the build failed with "profile-projects.json is missing", which is the same class as the census fixture
 * that took CI red for a day. `PROFILE_PROJECTS_SOURCE` still wins when it is set and readable, so the host build publishes the live index.
 */
const COMMITTED = new URL("../../../scripts/fixtures/profile-projects.json", import.meta.url).pathname;
const FROM_OPS = process.env.PROFILE_PROJECTS_SOURCE ?? "/work/ops/docs/state/profile-projects.json";
const SOURCE = (() => {
  try {
    return readFileSync(FROM_OPS) && FROM_OPS;
  } catch {
    return COMMITTED;
  }
})();
const OUT_DIR = join(ROOT, "public");
const OUT = join(OUT_DIR, "profile-projects.json");
const CHECK = process.argv.includes("--check");

if (!existsSync(SOURCE)) {
  /**
   * A missing source is a **failed emit**, not an empty file: publishing an empty profile would tell the world there are no properties, which is worse than a
   * build that stops.
   */
  console.error(`profile-projects: ${SOURCE} is missing — the profile page would publish "no properties"`);
  process.exit(2);
}

let parsed;
try {
  parsed = JSON.parse(readFileSync(SOURCE, "utf8"));
} catch (error) {
  console.error(`profile-projects: the source is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
if (!Array.isArray(parsed.properties) || typeof parsed.generatedAt !== "string") {
  console.error("profile-projects: the source has no properties array or generatedAt — refusing to publish an unshaped document");
  process.exit(2);
}

/**
 * Same order, same bytes, plus the fields a build can add honestly: where the plan fields came from, and the
 * build-time probe status of every property. The consumer shows `generatedAt` and `sourceHash` so freshness is
 * visible rather than assumed, and the ordering is fixed so a diff means a change rather than a reshuffle.
 */
const probes = await probeAllProperties(parsed.properties);
let payload;
try {
  payload = deriveProfile(parsed, probes);
} catch (error) {
  console.error(`profile-projects: ${error instanceof Error ? error.message : String(error)} — refusing to publish a profile that contradicts the wire`);
  process.exit(1);
}
const text = `${JSON.stringify(payload, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error(`profile-projects: ${OUT} is missing — the profile page's fetch would 404`);
    process.exit(1);
  }
  if (readFileSync(OUT, "utf8") !== text) {
    console.error(`profile-projects: ${OUT} does not match the generated profile — re-emit it`);
    process.exit(1);
  }
  console.log(`profile-projects: public/profile-projects.json matches the profile (${payload.properties.length} properties, ${payload.live} live, probe-derived status)`);
  process.exit(0);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT, text);
console.log(`profile-projects: wrote public/profile-projects.json — ${payload.properties.length} properties (${payload.live} live), ${text.length} bytes`);
